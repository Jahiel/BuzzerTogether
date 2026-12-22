// In-memory game sessions: every game rule and timer, with no socket.io dependency.
import { randomInt, randomUUID } from "node:crypto";
import { ErrorCodes, Limits, Roles, RoundStatus } from "./protocol.js";

export const HOST_GRACE_PERIOD_MS = 10 * 60 * 1000;
export const MAX_SESSIONS = 1000;
export const MAX_PLAYERS_PER_SESSION = 50;

const { CODE_ALPHABET, CODE_LENGTH, NAME_MAX_LENGTH } = Limits;
const CODE_PATTERN = new RegExp(`^[${CODE_ALPHABET}]{${CODE_LENGTH}}$`);
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// Control, zero-width, bidi, filler, variation selector, lone surrogate and blank braille characters. Emoji are
// blanked before the test: their joiners, variation selectors and tags are legitimate. Not removed: the lone
// surrogates on each side of one would join into a valid character.
const FORBIDDEN_NAME_CHARACTERS = /[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\p{Cs}\u2800]/u;
const EMOJI = /\p{RGI_Emoji}/gv;

export class SessionError extends Error {
  constructor(code) {
    super(code);
    this.name = "SessionError";
    this.code = code;
  }
}

function parseName(name) {
  if (typeof name !== "string") throw new SessionError(ErrorCodes.INVALID_NAME);
  const normalized = name.normalize("NFC");
  if (FORBIDDEN_NAME_CHARACTERS.test(normalized.replace(EMOJI, " "))) throw new SessionError(ErrorCodes.INVALID_NAME);
  const clean = normalized.replace(/\s+/g, " ").trim();
  const length = [...clean].length; // code points: an emoji counts as one
  if (length < 1 || length > NAME_MAX_LENGTH) throw new SessionError(ErrorCodes.INVALID_NAME);
  return clean;
}

function parseCode(code) {
  const text = typeof code === "string" ? code.trim().toUpperCase() : "";
  if (!CODE_PATTERN.test(text)) throw new SessionError(ErrorCodes.INVALID_CODE);
  return text;
}

const randomCode = () =>
  Array.from({ length: CODE_LENGTH }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("");

const newRound = (status) => ({ status, buzzedPlayerId: null, lockedOut: new Set() });

const byScoreThenName = (a, b) => b.score - a.score || a.name.localeCompare(b.name);

const identify = (session, seat) =>
  seat === session.host ? { role: Roles.HOST, playerId: null } : { role: Roles.PLAYER, playerId: seat.id };

function toView({ code, host, round, players }) {
  return {
    code,
    hostName: host.name,
    hostConnected: host.socketId !== null,
    round: { status: round.status, buzzedPlayerId: round.buzzedPlayerId, lockedOutPlayerIds: [...round.lockedOut] },
    players: [...players.values()]
      .sort(byScoreThenName)
      .map(({ id, name, score, socketId }) => ({ id, name, score, connected: socketId !== null })),
  };
}

const toJoinAck = (session, seat) => ({ ...identify(session, seat), token: seat.token, session: toView(session) });

// shortcut: sessions live in this process's memory, so a restart loses them and only one instance can run;
// move them to Redis with the socket.io Redis adapter when one instance is not enough.
export class SessionStore {
  #sessions = new Map(); // code -> session
  #bindings = new Map(); // socket id -> { session, seat }: a socket is in a session iff it is bound here
  #hostGracePeriodMs;
  #onExpired;

  constructor({ hostGracePeriodMs = HOST_GRACE_PERIOD_MS, onExpired = () => {} } = {}) {
    this.#hostGracePeriodMs = hostGracePeriodMs;
    this.#onExpired = onExpired;
  }

  get size() {
    return this.#sessions.size;
  }

  seatOf(socketId) {
    const bound = this.#bindings.get(socketId);
    return bound ? { code: bound.session.code, ...identify(bound.session, bound.seat) } : null;
  }

  view(code) {
    return toView(this.#sessions.get(code));
  }

  create(socketId, { name }) {
    const hostName = parseName(name);
    const bound = this.#bindings.get(socketId);
    if (bound) {
      // A retried create gets the same answer.
      if (bound.seat !== bound.session.host) throw new SessionError(ErrorCodes.ALREADY_IN_SESSION);
      return toJoinAck(bound.session, bound.seat);
    }
    if (this.#sessions.size >= MAX_SESSIONS) throw new SessionError(ErrorCodes.SERVER_FULL);
    let code = randomCode();
    while (this.#sessions.has(code)) code = randomCode();
    const session = {
      code,
      host: { name: hostName, token: randomUUID(), socketId: null },
      players: new Map(), // player id -> { id, name, score, token, socketId }
      round: newRound(RoundStatus.CLOSED),
      graceTimer: null,
    };
    this.#sessions.set(code, session);
    return this.#bind(socketId, session, session.host);
  }

  join(socketId, { code, name }) {
    const sessionCode = parseCode(code);
    const playerName = parseName(name);
    const bound = this.#bindings.get(socketId);
    if (bound) {
      // A retried join gets the same answer.
      // shortcut: a join whose ack is lost with its connection leaves an orphan offline seat holding that name
      // until the host removes it (the retry gets NAME_TAKEN); let a join reclaim an offline seat by name if
      // players hit this.
      const sameJoin =
        bound.seat !== bound.session.host && bound.session.code === sessionCode && bound.seat.name === playerName;
      if (!sameJoin) throw new SessionError(ErrorCodes.ALREADY_IN_SESSION);
      return toJoinAck(bound.session, bound.seat);
    }
    const session = this.#sessions.get(sessionCode);
    if (!session) throw new SessionError(ErrorCodes.SESSION_NOT_FOUND);
    if (session.players.size >= MAX_PLAYERS_PER_SESSION) throw new SessionError(ErrorCodes.SESSION_FULL);
    const lowerName = playerName.toLowerCase();
    for (const player of session.players.values()) {
      if (player.name.toLowerCase() === lowerName) throw new SessionError(ErrorCodes.NAME_TAKEN);
    }
    const player = { id: randomUUID(), name: playerName, score: 0, token: randomUUID(), socketId: null };
    session.players.set(player.id, player);
    return this.#bind(socketId, session, player);
  }

  leave(socketId) {
    const { session, seat } = this.#requireBinding(socketId);
    if (seat === session.host) {
      this.#end(session);
      return { code: session.code, ended: true };
    }
    this.#unseat(session, seat);
    return { code: session.code, ended: false };
  }

  open(socketId) {
    const session = this.#requireHost(socketId);
    if (session.round.status !== RoundStatus.CLOSED) throw new SessionError(ErrorCodes.INVALID_STATE);
    session.round = newRound(RoundStatus.OPEN);
    return session.code;
  }

  close(socketId) {
    const session = this.#requireHost(socketId);
    session.round = newRound(RoundStatus.CLOSED); // a no-op when already closed
    return session.code;
  }

  judge(socketId, { playerId, correct }) {
    if (typeof playerId !== "string" || typeof correct !== "boolean") {
      throw new SessionError(ErrorCodes.INVALID_PAYLOAD);
    }
    const session = this.#requireHost(socketId);
    const { round } = session;
    if (round.status !== RoundStatus.BUZZED || round.buzzedPlayerId !== playerId) {
      throw new SessionError(ErrorCodes.INVALID_STATE);
    }
    if (correct) {
      session.players.get(playerId).score += 1;
      session.round = newRound(RoundStatus.CLOSED);
    } else {
      round.status = RoundStatus.OPEN;
      round.buzzedPlayerId = null;
      round.lockedOut.add(playerId);
    }
    return session.code;
  }

  adjustScore(socketId, { playerId, delta }) {
    if (typeof playerId !== "string" || (delta !== 1 && delta !== -1)) {
      throw new SessionError(ErrorCodes.INVALID_PAYLOAD);
    }
    const session = this.#requireHost(socketId);
    const player = session.players.get(playerId);
    if (!player) throw new SessionError(ErrorCodes.PLAYER_NOT_FOUND);
    player.score = Math.max(0, player.score + delta);
    return session.code;
  }

  // Returns the session code and the removed player's socket id, null when they were offline.
  remove(socketId, { playerId }) {
    if (typeof playerId !== "string") throw new SessionError(ErrorCodes.INVALID_PAYLOAD);
    const session = this.#requireHost(socketId);
    const player = session.players.get(playerId);
    if (!player) throw new SessionError(ErrorCodes.PLAYER_NOT_FOUND);
    this.#unseat(session, player);
    return { code: session.code, removedSocketId: player.socketId };
  }

  // A new game with the same code and seats.
  restart(socketId) {
    const session = this.#requireHost(socketId);
    for (const player of session.players.values()) player.score = 0;
    session.round = newRound(RoundStatus.CLOSED);
    return session.code;
  }

  buzz(socketId) {
    const { session, seat } = this.#requireBinding(socketId);
    if (seat === session.host) throw new SessionError(ErrorCodes.NOT_PLAYER);
    const { round } = session;
    if (round.status !== RoundStatus.OPEN) throw new SessionError(ErrorCodes.ROUND_NOT_OPEN);
    if (round.lockedOut.has(seat.id)) throw new SessionError(ErrorCodes.LOCKED_OUT);
    round.status = RoundStatus.BUZZED;
    round.buzzedPlayerId = seat.id;
    return session.code;
  }

  // Returns the session code, or null when the socket held no seat.
  disconnect(socketId) {
    const bound = this.#bindings.get(socketId);
    if (!bound) return null;
    const { session, seat } = bound;
    this.#bindings.delete(socketId);
    seat.socketId = null;
    if (seat === session.host) {
      session.graceTimer = setTimeout(() => this.#expire(session), this.#hostGracePeriodMs);
      session.graceTimer.unref(); // a pending expiry must not keep the process alive
    }
    return session.code;
  }

  // Returns { joinAck, replacedSocketId }, or null when the auth names no live seat.
  resume(socketId, { code, token }) {
    const wellFormed =
      typeof code === "string" && CODE_PATTERN.test(code) && typeof token === "string" && UUID_PATTERN.test(token);
    const session = wellFormed ? this.#sessions.get(code) : undefined;
    const seat = session && [session.host, ...session.players.values()].find((candidate) => candidate.token === token);
    if (!seat) return null;
    const replacedSocketId = seat.socketId;
    if (replacedSocketId !== null) this.#bindings.delete(replacedSocketId);
    if (seat === session.host) clearTimeout(session.graceTimer);
    return { joinAck: this.#bind(socketId, session, seat), replacedSocketId };
  }

  #bind(socketId, session, seat) {
    seat.socketId = socketId;
    this.#bindings.set(socketId, { session, seat });
    return toJoinAck(session, seat);
  }

  #unseat({ players, round }, player) {
    if (player.socketId !== null) this.#bindings.delete(player.socketId);
    players.delete(player.id);
    round.lockedOut.delete(player.id);
    if (round.buzzedPlayerId === player.id) {
      round.status = RoundStatus.OPEN;
      round.buzzedPlayerId = null;
    }
  }

  #requireBinding(socketId) {
    const bound = this.#bindings.get(socketId);
    if (!bound) throw new SessionError(ErrorCodes.NOT_IN_SESSION);
    return bound;
  }

  #requireHost(socketId) {
    const { session, seat } = this.#requireBinding(socketId);
    if (seat !== session.host) throw new SessionError(ErrorCodes.NOT_HOST);
    return session;
  }

  #end(session) {
    clearTimeout(session.graceTimer);
    this.#sessions.delete(session.code);
    for (const seat of [session.host, ...session.players.values()]) {
      if (seat.socketId !== null) this.#bindings.delete(seat.socketId);
    }
  }

  #expire(session) {
    // The timer may be stale: only end this very session, and only while its host is still away.
    if (this.#sessions.get(session.code) !== session || session.host.socketId !== null) return;
    this.#end(session);
    this.#onExpired(session.code);
  }
}
