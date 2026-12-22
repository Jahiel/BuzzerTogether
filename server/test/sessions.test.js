import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, test } from "node:test";
import { ErrorCodes, Limits, Roles, RoundStatus } from "../src/protocol.js";
import { HOST_GRACE_PERIOD_MS, MAX_PLAYERS_PER_SESSION, MAX_SESSIONS, SessionStore } from "../src/sessions.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const throwsCode = (callback, code) => assert.throws(callback, { name: "SessionError", code });

// One session: a host and two players, Alice and Bob. host, alice and bob are their JoinAcks.
function setup(options) {
  const store = new SessionStore(options);
  const host = store.create("host-socket", { name: "Quiz master" });
  const { code } = host.session;
  const alice = store.join("alice-socket", { code, name: "Alice" });
  const bob = store.join("bob-socket", { code, name: "Bob" });
  return { store, code, host, alice, bob };
}

describe("create", () => {
  test("makes the caller the host of a new session", () => {
    const store = new SessionStore();
    const ack = store.create("host-socket", { name: "Quiz master" });
    assert.deepEqual([ack.role, ack.playerId], [Roles.HOST, null]);
    assert.match(ack.token, UUID);
    assert.match(ack.session.code, new RegExp(`^[${Limits.CODE_ALPHABET}]{${Limits.CODE_LENGTH}}$`));
    assert.deepEqual(ack.session, {
      code: ack.session.code,
      hostName: "Quiz master",
      hostConnected: true,
      round: { status: RoundStatus.CLOSED, buzzedPlayerId: null, lockedOutPlayerIds: [] },
      players: [],
    });
    assert.deepEqual(store.seatOf("host-socket"), { code: ack.session.code, role: Roles.HOST, playerId: null });
  });

  test("answers a repeated create with the same JoinAck and refuses it from a player", () => {
    const { store, code, host } = setup();
    const again = store.create("host-socket", { name: "Quiz master" });
    assert.deepEqual([again.role, again.token, again.session.code], [Roles.HOST, host.token, code]);
    assert.equal(store.size, 1);
    throwsCode(() => store.create("alice-socket", { name: "Alice" }), ErrorCodes.ALREADY_IN_SESSION);
  });

  test("refuses a new session past MAX_SESSIONS", () => {
    const store = new SessionStore();
    for (let i = 0; i < MAX_SESSIONS; i++) store.create(`socket-${i}`, { name: "Host" });
    throwsCode(() => store.create("one-more", { name: "Host" }), ErrorCodes.SERVER_FULL);
  });
});

describe("names", () => {
  test("are NFC-normalized, whitespace-collapsed and trimmed", () => {
    const { session } = new SessionStore().create("host-socket", { name: "  Cafe\u0301 \u00a0 \u2028 Cre\u0300me " });
    assert.equal(session.hostName, "Caf\u00e9 Cr\u00e8me");
  });

  test("have 1 to NAME_MAX_LENGTH code points", () => {
    const store = new SessionStore();
    const longest = "\u{1F600}".repeat(Limits.NAME_MAX_LENGTH);
    assert.equal(store.create("socket-1", { name: longest }).session.hostName, longest);
    throwsCode(() => store.create("socket-2", { name: `${longest}a` }), ErrorCodes.INVALID_NAME);
  });

  test("keep emoji built from invisible joiners, selectors and tags", () => {
    const family = "\u{1F468}\u200d\u{1F469}\u200d\u{1F467}";
    const scotland = "\u{1F3F4}\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F}";
    const keycap = "1\ufe0f\u20e3";
    for (const name of [`Sam ${family}`, scotland, keycap]) {
      assert.equal(new SessionStore().create("host-socket", { name }).session.hostName, name);
    }
  });

  test("reject blanks, hidden characters and non-strings", () => {
    const store = new SessionStore();
    const blanks = ["", "   ", "\u3000"];
    const hidden = ["Al\u0000ice", "Al\nice", "Al\u200bice", "\u202eAlice"]; // control, zero-width, bidi override
    // Hangul filler, blank braille, stray variation selector, lone surrogate, joiner between letters,
    // lone surrogates around an emoji.
    hidden.push("\u3164", "\u2800", "Alice\ufe0f", "Al\ud800ice", "Al\u200dice", "\ud83d\u{1F600}\ude00");
    for (const name of [...blanks, ...hidden, 42, null, undefined]) {
      throwsCode(() => store.create("host-socket", { name }), ErrorCodes.INVALID_NAME);
    }
  });
});

describe("join", () => {
  test("seats a player; the code is trimmed and case-insensitive", () => {
    const store = new SessionStore();
    const { session } = store.create("host-socket", { name: "Quiz master" });
    const ack = store.join("alice-socket", { code: ` ${session.code.toLowerCase()} `, name: "Alice" });
    assert.equal(ack.role, Roles.PLAYER);
    assert.match(ack.playerId, UUID);
    assert.match(ack.token, UUID);
    assert.notEqual(ack.token, ack.playerId);
    assert.deepEqual(ack.session.players, [{ id: ack.playerId, name: "Alice", score: 0, connected: true }]);
    assert.deepEqual(store.seatOf("alice-socket"), { code: session.code, role: Roles.PLAYER, playerId: ack.playerId });
  });

  test("rejects malformed and unknown codes", () => {
    const store = new SessionStore();
    for (const code of ["", "ABC", "ABCDE", "ABC0", "ABCI", "AB-C", 2345, null, undefined]) {
      throwsCode(() => store.join("alice-socket", { code, name: "Alice" }), ErrorCodes.INVALID_CODE);
    }
    throwsCode(() => store.join("alice-socket", { code: "ABCD", name: "Alice" }), ErrorCodes.SESSION_NOT_FOUND);
  });

  test("keeps player names unique, ignoring case; the host name is free", () => {
    const { store, code } = setup();
    throwsCode(() => store.join("carol-socket", { code, name: "aLiCe" }), ErrorCodes.NAME_TAKEN);
    assert.equal(store.join("carol-socket", { code, name: "quiz master" }).role, Roles.PLAYER);
  });

  test("refuses a player past MAX_PLAYERS_PER_SESSION", () => {
    const store = new SessionStore();
    const { code } = store.create("host-socket", { name: "Quiz master" }).session;
    for (let i = 0; i < MAX_PLAYERS_PER_SESSION; i++) store.join(`socket-${i}`, { code, name: `Player ${i}` });
    throwsCode(() => store.join("one-more", { code, name: "Latecomer" }), ErrorCodes.SESSION_FULL);
  });

  test("answers a repeated join with the same JoinAck and refuses any other join while seated", () => {
    const { store, code, alice } = setup();
    const again = store.join("alice-socket", { code: code.toLowerCase(), name: " Alice " });
    assert.deepEqual([again.playerId, again.token], [alice.playerId, alice.token]);
    assert.equal(store.view(code).players.length, 2);
    throwsCode(() => store.join("alice-socket", { code, name: "Alicia" }), ErrorCodes.ALREADY_IN_SESSION);
    throwsCode(() => store.join("host-socket", { code, name: "Quiz master" }), ErrorCodes.ALREADY_IN_SESSION);
  });
});

describe("rounds", () => {
  test("first buzz wins, a wrong answer locks out and reopens, a correct answer scores and closes", () => {
    const { store, code, alice, bob } = setup();
    const round = () => store.view(code).round;
    store.open("host-socket");
    assert.deepEqual(round(), { status: RoundStatus.OPEN, buzzedPlayerId: null, lockedOutPlayerIds: [] });
    store.buzz("alice-socket");
    throwsCode(() => store.buzz("bob-socket"), ErrorCodes.ROUND_NOT_OPEN);
    assert.deepEqual(round(), { status: RoundStatus.BUZZED, buzzedPlayerId: alice.playerId, lockedOutPlayerIds: [] });
    store.judge("host-socket", { playerId: alice.playerId, correct: false });
    assert.deepEqual(round(), { status: RoundStatus.OPEN, buzzedPlayerId: null, lockedOutPlayerIds: [alice.playerId] });
    throwsCode(() => store.buzz("alice-socket"), ErrorCodes.LOCKED_OUT);
    store.buzz("bob-socket");
    store.judge("host-socket", { playerId: bob.playerId, correct: true });
    assert.deepEqual(round(), { status: RoundStatus.CLOSED, buzzedPlayerId: null, lockedOutPlayerIds: [] });
    assert.deepEqual(
      store.view(code).players.map(({ name, score }) => [name, score]),
      [["Bob", 1], ["Alice", 0]],
    );
  });

  test("open works only on a closed round", () => {
    const { store } = setup();
    store.open("host-socket");
    throwsCode(() => store.open("host-socket"), ErrorCodes.INVALID_STATE);
    store.buzz("alice-socket");
    throwsCode(() => store.open("host-socket"), ErrorCodes.INVALID_STATE);
  });

  test("buzz needs an open round", () => {
    const { store } = setup();
    throwsCode(() => store.buzz("alice-socket"), ErrorCodes.ROUND_NOT_OPEN);
  });

  test("judge needs a buzzed round, the buzzed player and a well-formed payload", () => {
    const { store, alice, bob } = setup();
    const judge = (payload) => () => store.judge("host-socket", payload);
    throwsCode(judge({ playerId: alice.playerId, correct: true }), ErrorCodes.INVALID_STATE);
    store.open("host-socket");
    throwsCode(judge({ playerId: alice.playerId, correct: true }), ErrorCodes.INVALID_STATE);
    store.buzz("alice-socket");
    throwsCode(judge({ playerId: bob.playerId, correct: true }), ErrorCodes.INVALID_STATE);
    throwsCode(judge({ playerId: alice.playerId, correct: "yes" }), ErrorCodes.INVALID_PAYLOAD);
    throwsCode(judge({ playerId: 1, correct: true }), ErrorCodes.INVALID_PAYLOAD);
  });

  test("close ends the round without points; closing a closed round is a no-op", () => {
    const { store, code, alice } = setup();
    store.open("host-socket");
    store.buzz("alice-socket");
    store.judge("host-socket", { playerId: alice.playerId, correct: false });
    store.buzz("bob-socket");
    store.close("host-socket");
    const closed = store.view(code);
    assert.deepEqual(closed.round, { status: RoundStatus.CLOSED, buzzedPlayerId: null, lockedOutPlayerIds: [] });
    assert.deepEqual(closed.players.map(({ score }) => score), [0, 0]);
    assert.equal(store.close("host-socket"), code);
    assert.deepEqual(store.view(code), closed);
  });

  test("only the host runs rounds, only players buzz, and only seated sockets act", () => {
    const { store, alice } = setup();
    throwsCode(() => store.open("alice-socket"), ErrorCodes.NOT_HOST);
    throwsCode(() => store.close("alice-socket"), ErrorCodes.NOT_HOST);
    throwsCode(() => store.judge("alice-socket", { playerId: alice.playerId, correct: true }), ErrorCodes.NOT_HOST);
    throwsCode(() => store.buzz("host-socket"), ErrorCodes.NOT_PLAYER);
    throwsCode(() => store.open("stranger"), ErrorCodes.NOT_IN_SESSION);
    throwsCode(() => store.buzz("stranger"), ErrorCodes.NOT_IN_SESSION);
    throwsCode(() => store.leave("stranger"), ErrorCodes.NOT_IN_SESSION);
  });
});

describe("score corrections", () => {
  test("add or remove one point in any round state, never go below 0 and leave the round alone", () => {
    const { store, code, alice } = setup();
    const adjust = (delta) => {
      const { round } = store.view(code);
      assert.equal(store.adjustScore("host-socket", { playerId: alice.playerId, delta }), code);
      assert.deepEqual(store.view(code).round, round);
      return store.view(code).players.find(({ id }) => id === alice.playerId).score;
    };
    assert.equal(adjust(-1), 0);
    assert.equal(adjust(1), 1);
    store.open("host-socket");
    assert.equal(adjust(1), 2);
    store.buzz("alice-socket");
    assert.equal(adjust(-1), 1);
    store.disconnect("alice-socket");
    assert.equal(adjust(-1), 0);
  });

  test("need the host, a player of this session and a delta of exactly 1 or -1", () => {
    const { store, alice } = setup();
    const { playerId } = alice;
    for (const delta of [0, 2, -2, 0.5, NaN, "1", true, null, undefined]) {
      throwsCode(() => store.adjustScore("host-socket", { playerId, delta }), ErrorCodes.INVALID_PAYLOAD);
    }
    throwsCode(() => store.adjustScore("host-socket", { playerId: 1, delta: 1 }), ErrorCodes.INVALID_PAYLOAD);
    throwsCode(() => store.adjustScore("alice-socket", { playerId, delta: 1 }), ErrorCodes.NOT_HOST);
    throwsCode(() => store.adjustScore("stranger", { playerId, delta: 1 }), ErrorCodes.NOT_IN_SESSION);
    store.create("other-host-socket", { name: "Other host" });
    throwsCode(() => store.adjustScore("other-host-socket", { playerId, delta: 1 }), ErrorCodes.PLAYER_NOT_FOUND);
  });
});

describe("leave", () => {
  test("a player leaving loses the seat, is pruned from lockouts and reopens a round they buzzed", () => {
    const { store, code, alice } = setup();
    store.open("host-socket");
    store.buzz("alice-socket");
    store.judge("host-socket", { playerId: alice.playerId, correct: false });
    store.buzz("bob-socket");
    assert.deepEqual(store.leave("bob-socket"), { code, ended: false });
    assert.deepEqual(store.view(code).round, {
      status: RoundStatus.OPEN,
      buzzedPlayerId: null,
      lockedOutPlayerIds: [alice.playerId],
    });
    assert.deepEqual(store.leave("alice-socket"), { code, ended: false });
    assert.deepEqual(store.view(code).round.lockedOutPlayerIds, []);
    assert.deepEqual(store.view(code).players, []);
    assert.equal(store.seatOf("bob-socket"), null);
  });

  test("the host leaving ends the session and unbinds every seat", () => {
    const { store, code } = setup();
    assert.deepEqual(store.leave("host-socket"), { code, ended: true });
    assert.equal(store.size, 0);
    for (const socketId of ["host-socket", "alice-socket", "bob-socket"]) assert.equal(store.seatOf(socketId), null);
    throwsCode(() => store.join("carol-socket", { code, name: "Carol" }), ErrorCodes.SESSION_NOT_FOUND);
  });
});

describe("remove", () => {
  test("cleans the round up like a leave and refuses the old seat", () => {
    const { store, code, alice, bob } = setup();
    store.open("host-socket");
    store.buzz("alice-socket");
    store.judge("host-socket", { playerId: alice.playerId, correct: false });
    store.buzz("bob-socket");
    const removed = store.remove("host-socket", { playerId: bob.playerId });
    assert.deepEqual(removed, { code, removedSocketId: "bob-socket" });
    assert.deepEqual(store.view(code).round, {
      status: RoundStatus.OPEN,
      buzzedPlayerId: null,
      lockedOutPlayerIds: [alice.playerId],
    });
    assert.equal(store.seatOf("bob-socket"), null);
    assert.equal(store.disconnect("bob-socket"), null);
    assert.equal(store.resume("bob-socket-2", { code, token: bob.token }), null);
    store.remove("host-socket", { playerId: alice.playerId });
    assert.deepEqual(store.view(code).round.lockedOutPlayerIds, []);
    assert.deepEqual(store.view(code).players, []);
  });

  test("works on an offline player and frees the nickname", () => {
    const { store, code, alice } = setup();
    store.disconnect("alice-socket");
    const removed = store.remove("host-socket", { playerId: alice.playerId });
    assert.deepEqual(removed, { code, removedSocketId: null });
    assert.equal(store.resume("alice-socket-2", { code, token: alice.token }), null);
    assert.notEqual(store.join("alice-socket-2", { code, name: "Alice" }).playerId, alice.playerId);
  });

  test("needs the host and a player of this session", () => {
    const { store, code, alice } = setup();
    const { playerId } = alice;
    throwsCode(() => store.remove("host-socket", { playerId: 1 }), ErrorCodes.INVALID_PAYLOAD);
    throwsCode(() => store.remove("bob-socket", { playerId }), ErrorCodes.NOT_HOST);
    throwsCode(() => store.remove("stranger", { playerId }), ErrorCodes.NOT_IN_SESSION);
    store.create("other-host-socket", { name: "Other host" });
    throwsCode(() => store.remove("other-host-socket", { playerId }), ErrorCodes.PLAYER_NOT_FOUND);
    assert.equal(store.view(code).players.length, 2);
  });
});

describe("restart", () => {
  test("resets every score and the round, keeping the code and the seats, even offline", () => {
    const { store, code, alice, bob } = setup();
    for (const { playerId } of [alice, bob]) store.adjustScore("host-socket", { playerId, delta: 1 });
    store.open("host-socket");
    store.buzz("alice-socket");
    store.judge("host-socket", { playerId: alice.playerId, correct: false });
    store.buzz("bob-socket");
    store.disconnect("bob-socket");
    assert.equal(store.restart("host-socket"), code);
    const { round, players } = store.view(code);
    assert.deepEqual(round, { status: RoundStatus.CLOSED, buzzedPlayerId: null, lockedOutPlayerIds: [] });
    assert.deepEqual(players, [
      { id: alice.playerId, name: "Alice", score: 0, connected: true },
      { id: bob.playerId, name: "Bob", score: 0, connected: false },
    ]);
    assert.equal(store.resume("bob-socket-2", { code, token: bob.token }).joinAck.playerId, bob.playerId);
  });

  test("needs the host", () => {
    const { store } = setup();
    throwsCode(() => store.restart("alice-socket"), ErrorCodes.NOT_HOST);
    throwsCode(() => store.restart("stranger"), ErrorCodes.NOT_IN_SESSION);
  });
});

describe("connections", () => {
  test("disconnect marks the seat offline and is a no-op for an unbound socket", () => {
    const { store, code } = setup();
    assert.equal(store.disconnect("alice-socket"), code);
    assert.equal(store.seatOf("alice-socket"), null);
    assert.deepEqual(
      store.view(code).players.map(({ name, connected }) => [name, connected]),
      [["Alice", false], ["Bob", true]],
    );
    assert.equal(store.disconnect("alice-socket"), null);
    assert.equal(store.disconnect("stranger"), null);
  });

  test("resume rebinds an offline seat, keeping its token", () => {
    const { store, code, alice } = setup();
    store.disconnect("alice-socket");
    const { joinAck, replacedSocketId } = store.resume("alice-socket-2", { code, token: alice.token });
    assert.equal(replacedSocketId, null);
    assert.deepEqual([joinAck.role, joinAck.playerId, joinAck.token], [Roles.PLAYER, alice.playerId, alice.token]);
    assert.equal(joinAck.session.players.find(({ id }) => id === alice.playerId).connected, true);
    assert.deepEqual(store.seatOf("alice-socket-2"), { code, role: Roles.PLAYER, playerId: alice.playerId });
  });

  test("resume of a live seat replaces the old socket", () => {
    const { store, code, alice } = setup();
    assert.equal(store.resume("alice-socket-2", { code, token: alice.token }).replacedSocketId, "alice-socket");
    assert.equal(store.seatOf("alice-socket"), null);
    assert.equal(store.disconnect("alice-socket"), null);
    assert.equal(store.view(code).players.find(({ id }) => id === alice.playerId).connected, true);
  });

  test("resume returns null when the auth names no live seat", () => {
    const { store, code, alice } = setup();
    const otherCode = store.create("other-host-socket", { name: "Other host" }).session.code;
    for (const auth of [
      {},
      { code, token: "not-a-uuid" },
      { code, token: randomUUID() },
      { code: code.toLowerCase(), token: alice.token },
      { code: otherCode, token: alice.token },
      { code: 1234, token: alice.token },
    ]) {
      assert.equal(store.resume("new-socket", auth), null);
    }
    assert.equal(store.seatOf("new-socket"), null);
  });
});

describe("host grace period", () => {
  test("ends the session when the host stays offline for the whole period", (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const expired = [];
    const { store, code } = setup({ onExpired: (expiredCode) => expired.push(expiredCode) });
    store.disconnect("host-socket");
    assert.equal(store.view(code).hostConnected, false);
    t.mock.timers.tick(HOST_GRACE_PERIOD_MS - 1);
    assert.deepEqual([expired, store.size], [[], 1]);
    t.mock.timers.tick(1);
    assert.deepEqual([expired, store.size], [[code], 0]);
    assert.equal(store.seatOf("alice-socket"), null);
  });

  test("is cancelled when the host comes back, and restarts in full on the next disconnect", (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const expired = [];
    const { store, code, host } = setup({ onExpired: (expiredCode) => expired.push(expiredCode) });
    store.disconnect("host-socket");
    t.mock.timers.tick(HOST_GRACE_PERIOD_MS - 1);
    store.resume("host-socket-2", { code, token: host.token });
    assert.equal(store.view(code).hostConnected, true);
    store.disconnect("host-socket-2");
    t.mock.timers.tick(HOST_GRACE_PERIOD_MS - 1);
    assert.deepEqual([expired, store.size], [[], 1]);
    t.mock.timers.tick(1);
    assert.deepEqual([expired, store.size], [[code], 0]);
  });
});

describe("view", () => {
  test("sorts players by score then name and never exposes tokens or socket ids", () => {
    const { store, code, host, alice, bob } = setup();
    const carol = store.join("carol-socket", { code, name: "carol" });
    store.open("host-socket");
    store.buzz("bob-socket");
    store.judge("host-socket", { playerId: bob.playerId, correct: true });
    const view = store.view(code);
    assert.deepEqual(
      view.players.map(({ name }) => name),
      ["Bob", "Alice", "carol"],
    );
    const json = JSON.stringify(view);
    for (const secret of [host.token, alice.token, bob.token, carol.token, "-socket"]) {
      assert.equal(json.includes(secret), false);
    }
  });
});
