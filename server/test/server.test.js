import assert from "node:assert/strict";
import { once } from "node:events";
import { afterEach, test } from "node:test";
import { io } from "socket.io-client";
import {
  ClientEvents,
  ErrorCodes,
  PROTOCOL_VERSION,
  Roles,
  RoundStatus,
  ServerEvents,
  SessionEndReasons,
} from "../src/protocol.js";
import { createServer, MAX_FAILED_JOINS } from "../src/server.js";

const TIMEOUT_MS = 2000;
const clients = [];
let server;
let url;

async function start(options) {
  server = createServer({ port: 0, ...options });
  url = `http://localhost:${await server.listen()}`;
}

afterEach(async () => {
  for (const socket of clients.splice(0)) socket.disconnect();
  await server.close();
});

function connect(auth = {}) {
  const socket = io(url, {
    auth: { version: PROTOCOL_VERSION, ...auth },
    transports: ["websocket"],
    reconnection: false,
    forceNew: true,
  });
  clients.push(socket);
  return socket;
}

const send = (socket, event, payload = {}) => socket.timeout(TIMEOUT_MS).emitWithAck(event, payload);

// Resolves with the first payload of the event that passes the check, so stale broadcasts are skipped.
function waitFor(socket, event, check = () => true) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${event}`)), TIMEOUT_MS);
    socket.on(event, function listener(payload) {
      if (!check(payload)) return;
      clearTimeout(timer);
      socket.off(event, listener);
      resolve(payload);
    });
  });
}

// A host and two players, Alice and Bob, in one session.
async function startGame() {
  const host = connect();
  const created = await send(host, ClientEvents.CREATE_SESSION, { name: "Quiz master" });
  const { code } = created.session;
  const alice = connect();
  const bob = connect();
  const aliceSeat = await send(alice, ClientEvents.JOIN_SESSION, { code, name: "Alice" });
  const bobSeat = await send(bob, ClientEvents.JOIN_SESSION, { code: code.toLowerCase(), name: "Bob" });
  return { code, host, alice, bob, created, aliceSeat, bobSeat };
}

const roomMembers = async (code) => (await server.io.in(code).fetchSockets()).map(({ id }) => id);

test("/health answers GET and HEAD, with or without a query; anything else gets 404", async () => {
  await start();
  const health = await fetch(`${url}/health`);
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { status: "ok" });
  assert.equal((await fetch(`${url}/health?probe=1`)).status, 200);
  assert.equal((await fetch(`${url}/health`, { method: "HEAD" })).status, 200);
  assert.equal((await fetch(`${url}/health`, { method: "POST" })).status, 404);
  assert.equal((await fetch(`${url}/elsewhere`)).status, 404);
});

test("a host and two players play a full round", async () => {
  await start();
  const { code, host, alice, bob, created, aliceSeat, bobSeat } = await startGame();
  assert.deepEqual([created.ok, created.role, created.playerId], [true, Roles.HOST, null]);
  assert.deepEqual([aliceSeat.role, bobSeat.role, bobSeat.session.code], [Roles.PLAYER, Roles.PLAYER, code]);

  const opened = waitFor(alice, ServerEvents.SESSION_STATE, ({ round }) => round.status === RoundStatus.OPEN);
  assert.deepEqual(await send(host, ClientEvents.OPEN_ROUND), { ok: true });
  await opened;

  assert.deepEqual(await send(alice, ClientEvents.BUZZ), { ok: true });
  assert.deepEqual(await send(host, ClientEvents.JUDGE_ROUND, { playerId: bobSeat.playerId, correct: true }), {
    ok: false,
    error: ErrorCodes.INVALID_STATE,
  });

  // A wrong answer locks Alice out and reopens the buzzers for Bob.
  const reopened = waitFor(bob, ServerEvents.SESSION_STATE, ({ round }) =>
    round.lockedOutPlayerIds.includes(aliceSeat.playerId),
  );
  assert.deepEqual(await send(host, ClientEvents.JUDGE_ROUND, { playerId: aliceSeat.playerId, correct: false }), {
    ok: true,
  });
  assert.equal((await reopened).round.status, RoundStatus.OPEN);
  assert.deepEqual(await send(alice, ClientEvents.BUZZ), { ok: false, error: ErrorCodes.LOCKED_OUT });
  assert.deepEqual(await send(bob, ClientEvents.BUZZ), { ok: true });

  // A correct answer scores and closes the round, for everyone.
  const scored = [host, alice, bob].map((socket) =>
    waitFor(socket, ServerEvents.SESSION_STATE, ({ players }) => players.some(({ score }) => score > 0)),
  );
  assert.deepEqual(await send(host, ClientEvents.JUDGE_ROUND, { playerId: bobSeat.playerId, correct: true }), {
    ok: true,
  });
  for (const { round, players } of await Promise.all(scored)) {
    assert.equal(round.status, RoundStatus.CLOSED);
    assert.deepEqual(
      players.map(({ name, score }) => [name, score]),
      [["Bob", 1], ["Alice", 0]],
    );
  }
});

test("the host corrects a score and everyone gets it", async () => {
  await start();
  const { host, alice, bob, bobSeat } = await startGame();
  const correction = { playerId: bobSeat.playerId, delta: 1 };
  const corrected = [host, alice, bob].map((socket) =>
    waitFor(socket, ServerEvents.SESSION_STATE, ({ players }) => players[0].name === "Bob" && players[0].score === 1),
  );
  assert.deepEqual(await send(host, ClientEvents.ADJUST_SCORE, correction), { ok: true });
  await Promise.all(corrected);
  assert.deepEqual(await send(bob, ClientEvents.ADJUST_SCORE, correction), { ok: false, error: ErrorCodes.NOT_HOST });
});

test("the host starts a new game and everyone gets the reset scores", async () => {
  await start();
  const { host, alice, bob, aliceSeat } = await startGame();
  await send(host, ClientEvents.ADJUST_SCORE, { playerId: aliceSeat.playerId, delta: 1 });
  assert.deepEqual(await send(alice, ClientEvents.RESTART_SESSION), { ok: false, error: ErrorCodes.NOT_HOST });
  const scored = [host, alice, bob].map((socket) => waitFor(socket, ServerEvents.SESSION_STATE));
  assert.deepEqual(await send(host, ClientEvents.RESTART_SESSION), { ok: true });
  for (const { players } of await Promise.all(scored)) {
    assert.deepEqual(players.map(({ name, score }) => [name, score]), [["Alice", 0], ["Bob", 0]]);
  }
});

test("a double buzz: only the first to reach the server wins", async () => {
  await start();
  const { host, alice, bob, aliceSeat, bobSeat } = await startGame();
  await send(host, ClientEvents.OPEN_ROUND);
  const buzzed = waitFor(host, ServerEvents.SESSION_STATE, ({ round }) => round.status === RoundStatus.BUZZED);
  const acks = await Promise.all([send(alice, ClientEvents.BUZZ), send(bob, ClientEvents.BUZZ)]);
  assert.deepEqual(
    acks.filter(({ ok }) => ok),
    [{ ok: true }],
  );
  assert.deepEqual(
    acks.filter(({ ok }) => !ok),
    [{ ok: false, error: ErrorCodes.ROUND_NOT_OPEN }],
  );
  const winnerId = acks[0].ok ? aliceSeat.playerId : bobSeat.playerId;
  assert.equal((await buzzed).round.buzzedPlayerId, winnerId);
});

test("a player resumes their seat in the handshake, before any buffered event", async () => {
  await start();
  const { code, host, alice, aliceSeat } = await startGame();
  const aliceOnline = (online) => ({ players }) =>
    players.find(({ id }) => id === aliceSeat.playerId).connected === online;
  const offline = waitFor(host, ServerEvents.SESSION_STATE, aliceOnline(false));
  alice.disconnect();
  await offline;
  await send(host, ClientEvents.OPEN_ROUND);

  const online = waitFor(host, ServerEvents.SESSION_STATE, aliceOnline(true));
  const aliceAgain = connect({ code, token: aliceSeat.token });
  const resumed = waitFor(aliceAgain, ServerEvents.SESSION_RESUMED);
  // Emitted before the connection is up: the client buffers it, and the server must know the seat by then.
  assert.deepEqual(await send(aliceAgain, ClientEvents.BUZZ), { ok: true });
  const { role, playerId, token, session } = await resumed;
  assert.deepEqual([role, playerId, token, session.code], [Roles.PLAYER, aliceSeat.playerId, aliceSeat.token, code]);
  await online;
});

test("resuming a seat that is live elsewhere ends it there with REPLACED", async () => {
  await start();
  const { code, alice, aliceSeat } = await startGame();
  const replaced = waitFor(alice, ServerEvents.SESSION_ENDED);
  const aliceAgain = connect({ code, token: aliceSeat.token });
  const resumed = waitFor(aliceAgain, ServerEvents.SESSION_RESUMED);
  assert.deepEqual(await replaced, { reason: SessionEndReasons.REPLACED });
  assert.equal((await resumed).playerId, aliceSeat.playerId);
  const members = await roomMembers(code);
  assert.deepEqual([members.includes(alice.id), members.includes(aliceAgain.id)], [false, true]);
  assert.deepEqual(await send(alice, ClientEvents.BUZZ), { ok: false, error: ErrorCodes.NOT_IN_SESSION });
});

test("a handshake naming no live seat gets NOT_FOUND", async () => {
  await start();
  const socket = connect({ code: "ABCD", token: "00000000-0000-4000-8000-000000000000" });
  assert.deepEqual(await waitFor(socket, ServerEvents.SESSION_ENDED), { reason: SessionEndReasons.NOT_FOUND });
});

test("another or a missing protocol version is refused, and the seat it names stays as it was", async () => {
  await start();
  const { code, alice, aliceSeat } = await startGame();
  for (const version of [PROTOCOL_VERSION + 1, String(PROTOCOL_VERSION), undefined]) {
    const socket = connect({ version, code, token: aliceSeat.token });
    assert.equal((await waitFor(socket, "connect_error")).message, ErrorCodes.VERSION_MISMATCH);
  }
  assert.equal((await roomMembers(code)).includes(alice.id), true);
});

test("a player leaving frees their seat", async () => {
  await start();
  const { code, host, bob, bobSeat } = await startGame();
  const left = waitFor(host, ServerEvents.SESSION_STATE, ({ players }) => players.length === 1);
  assert.deepEqual(await send(bob, ClientEvents.LEAVE_SESSION), { ok: true });
  assert.equal((await left).players.some(({ id }) => id === bobSeat.playerId), false);
  assert.equal((await roomMembers(code)).includes(bob.id), false);
  assert.deepEqual(await send(bob, ClientEvents.BUZZ), { ok: false, error: ErrorCodes.NOT_IN_SESSION });
});

test("the host removes a player, who gets REMOVED, leaves the room and can join again", async () => {
  await start();
  const { code, host, alice, bob, bobSeat } = await startGame();
  const target = { playerId: bobSeat.playerId };
  assert.deepEqual(await send(alice, ClientEvents.REMOVE_PLAYER, target), { ok: false, error: ErrorCodes.NOT_HOST });
  const ended = waitFor(bob, ServerEvents.SESSION_ENDED);
  const left = [host, alice].map((socket) =>
    waitFor(socket, ServerEvents.SESSION_STATE, ({ players }) => players.length === 1 && players[0].name === "Alice"),
  );
  assert.deepEqual(await send(host, ClientEvents.REMOVE_PLAYER, target), { ok: true });
  assert.deepEqual(await ended, { reason: SessionEndReasons.REMOVED });
  await Promise.all(left);
  assert.equal((await roomMembers(code)).includes(bob.id), false);
  assert.deepEqual(await send(bob, ClientEvents.BUZZ), { ok: false, error: ErrorCodes.NOT_IN_SESSION });
  assert.equal((await send(bob, ClientEvents.JOIN_SESSION, { code, name: "Bob" })).ok, true);
});

test("a player removed while offline is refused when resuming", async () => {
  await start();
  const { code, host, bob, bobSeat } = await startGame();
  const offline = waitFor(host, ServerEvents.SESSION_STATE, ({ players }) => players.some((p) => !p.connected));
  bob.disconnect();
  await offline;
  assert.deepEqual(await send(host, ClientEvents.REMOVE_PLAYER, { playerId: bobSeat.playerId }), { ok: true });
  const bobAgain = connect({ code, token: bobSeat.token });
  assert.deepEqual(await waitFor(bobAgain, ServerEvents.SESSION_ENDED), { reason: SessionEndReasons.NOT_FOUND });
});

test("the host leaving ends the session for everyone with HOST_ENDED", async () => {
  await start();
  const { code, host, alice, bob } = await startGame();
  const ended = [alice, bob].map((socket) => waitFor(socket, ServerEvents.SESSION_ENDED));
  assert.deepEqual(await send(host, ClientEvents.LEAVE_SESSION), { ok: true });
  const hostEnded = { reason: SessionEndReasons.HOST_ENDED };
  assert.deepEqual(await Promise.all(ended), [hostEnded, hostEnded]);
  assert.deepEqual(await roomMembers(code), []);
  assert.deepEqual(await send(alice, ClientEvents.BUZZ), { ok: false, error: ErrorCodes.NOT_IN_SESSION });
  assert.deepEqual(await send(bob, ClientEvents.JOIN_SESSION, { code, name: "Bob" }), {
    ok: false,
    error: ErrorCodes.SESSION_NOT_FOUND,
  });
});

test("a host offline past the grace period ends the session with EXPIRED", async () => {
  await start({ hostGracePeriodMs: 50 });
  const { code, host, alice } = await startGame();
  const expired = waitFor(alice, ServerEvents.SESSION_ENDED);
  host.disconnect();
  assert.deepEqual(await expired, { reason: SessionEndReasons.EXPIRED });
  assert.deepEqual(await roomMembers(code), []);
});

test("payloads are validated at the boundary", async () => {
  await start();
  const host = connect();
  const { code } = (await send(host, ClientEvents.CREATE_SESSION, { name: "Quiz master" })).session;
  const socket = connect();
  const invalid = { ok: false, error: ErrorCodes.INVALID_PAYLOAD };
  assert.deepEqual(await socket.timeout(TIMEOUT_MS).emitWithAck(ClientEvents.JOIN_SESSION), invalid);
  for (const payload of [code, 42, null, [code]]) {
    assert.deepEqual(await send(socket, ClientEvents.JOIN_SESSION, payload), invalid);
  }
  const extraArgument = socket.timeout(TIMEOUT_MS).emitWithAck(ClientEvents.JOIN_SESSION, { code, name: "A" }, "x");
  assert.deepEqual(await extraArgument, invalid);
  assert.deepEqual(await send(socket, ClientEvents.JUDGE_ROUND, { playerId: 1, correct: "yes" }), invalid);
  assert.deepEqual(await send(socket, ClientEvents.JOIN_SESSION, { code, name: "\u202e" }), {
    ok: false,
    error: ErrorCodes.INVALID_NAME,
  });
  assert.deepEqual(await send(socket, ClientEvents.JOIN_SESSION, { code: "??", name: "Alice" }), {
    ok: false,
    error: ErrorCodes.INVALID_CODE,
  });
  // An event without an ack is ignored: no session gets created, so the socket is still free to join.
  socket.emit(ClientEvents.CREATE_SESSION, { name: "Ghost" });
  assert.equal((await send(socket, ClientEvents.JOIN_SESSION, { code, name: "Alice" })).ok, true);
});

test("a connection is closed after MAX_FAILED_JOINS wrong codes, each of them answered", async () => {
  await start();
  const { code } = (await send(connect(), ClientEvents.CREATE_SESSION, { name: "Quiz master" })).session;
  const guesser = connect();
  const closed = waitFor(guesser, "disconnect");
  // Sent at once, with the right code queued behind the last allowed guess: it must not get through.
  const guesses = Array.from({ length: MAX_FAILED_JOINS }, (_, i) =>
    send(guesser, ClientEvents.JOIN_SESSION, { code: i % 2 ? "??" : code.replace(/./g, "Z"), name: "Eve" }),
  );
  const late = assert.rejects(send(guesser, ClientEvents.JOIN_SESSION, { code, name: "Eve" }));
  for (const [i, ack] of (await Promise.all(guesses)).entries()) {
    assert.equal(ack.error, i % 2 ? ErrorCodes.INVALID_CODE : ErrorCodes.SESSION_NOT_FOUND);
  }
  await closed;
  await late;
  assert.equal((await roomMembers(code)).length, 1);
  assert.equal((await send(connect(), ClientEvents.JOIN_SESSION, { code, name: "Alice" })).ok, true);
});

test("a seated player is never cut off by the guess limit", async () => {
  await start();
  const { alice } = await startGame();
  for (let i = 0; i <= MAX_FAILED_JOINS; i++) {
    const ack = await send(alice, ClientEvents.JOIN_SESSION, { code: "??", name: "Alice" });
    assert.equal(ack.error, ErrorCodes.INVALID_CODE);
  }
  assert.deepEqual(await send(alice, ClientEvents.BUZZ), { ok: false, error: ErrorCodes.ROUND_NOT_OPEN });
});

test("a taken nickname does not count as a failed guess", async () => {
  await start();
  const { code } = await startGame();
  const socket = connect();
  for (let i = 0; i < MAX_FAILED_JOINS; i++) {
    const ack = await send(socket, ClientEvents.JOIN_SESSION, { code, name: "Alice" });
    assert.equal(ack.error, ErrorCodes.NAME_TAKEN);
  }
  assert.equal((await send(socket, ClientEvents.JOIN_SESSION, { code, name: "Carol" })).ok, true);
});

test("a connection carries one socket: leaving the namespace and connecting again is refused", async () => {
  await start();
  const socket = connect();
  await waitFor(socket, "connect");
  const refused = waitFor(socket, "connect_error");
  // Raw packets, as an attacker would send them: "1" leaves the namespace, "0" connects to it again.
  // Socket.IO closes a connection that sends "0" before "1" is processed, so wait for the server to handle it.
  const left = once(server.io.sockets.sockets.get(socket.id), "disconnect");
  socket.io.engine.write("1");
  await left;
  socket.io.engine.write("0");
  assert.equal((await refused).message, "One socket per connection");
});
