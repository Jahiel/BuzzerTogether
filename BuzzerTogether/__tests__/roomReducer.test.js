import { roomReducer } from "../context/SessionContext";
import { Roles, RoundStatus, SessionEndReasons } from "../utils/protocol";

jest.mock("@react-native-async-storage/async-storage", () =>
  require("@react-native-async-storage/async-storage/jest/async-storage-mock"),
);

const session = {
  code: "AB2C",
  hostName: "Host",
  hostConnected: true,
  round: { status: RoundStatus.CLOSED, buzzedPlayerId: null, lockedOutPlayerIds: [] },
  players: [{ id: "p1", name: "Ann", score: 2, connected: true }],
};
const later = { ...session, players: [{ ...session.players[0], score: 3 }] };

const outside = {
  connected: true,
  ready: true,
  rejoining: null,
  role: null,
  playerId: null,
  session: null,
  gameOver: null,
  notice: null,
};
const playing = { ...outside, role: Roles.PLAYER, playerId: "p1", session };

const reduce = (state, ...actions) => actions.reduce(roomReducer, state);

describe("roomReducer", () => {
  test("is ready on connect only when no seat waits to be resumed", () => {
    const offline = { ...outside, connected: false, ready: false };
    expect(reduce(offline, { type: "connected", holdsSeat: false }).ready).toBe(true);
    expect(reduce(offline, { type: "connected", holdsSeat: true }).ready).toBe(false);
  });

  test("keeps the room on disconnect, but not ready", () => {
    const state = reduce(playing, { type: "disconnected" });
    expect(state).toMatchObject({ connected: false, ready: false, session });
  });

  test("enters a created, joined or resumed seat", () => {
    const waiting = { ...outside, ready: false, notice: "old notice" };
    const entered = { type: "entered", role: Roles.HOST, playerId: null, session };
    expect(reduce(waiting, entered)).toEqual({ ...outside, role: Roles.HOST, session });
  });

  test("applies session views only while in a session", () => {
    expect(reduce(playing, { type: "state", session: later }).session).toBe(later);
    expect(reduce(outside, { type: "state", session: later })).toBe(outside);
  });

  test.each([SessionEndReasons.HOST_ENDED, SessionEndReasons.EXPIRED])(
    "%s shows the final scores of the last session",
    (reason) => {
      expect(reduce(playing, { type: "ended", reason })).toEqual({
        ...outside,
        gameOver: { reason, session, playerId: "p1" },
      });
    },
  );

  test("ignores the server's echo of the end the host triggered", () => {
    const over = reduce(playing, { type: "ended", reason: SessionEndReasons.HOST_ENDED });
    expect(reduce(over, { type: "ended", reason: SessionEndReasons.HOST_ENDED })).toBe(over);
  });

  test.each([
    [SessionEndReasons.REPLACED, "This seat is now used on another screen."],
    [SessionEndReasons.REMOVED, "The host removed you from the game."],
    [SessionEndReasons.NOT_FOUND, "Your last session is no longer available."],
  ])("%s goes back home with a notice", (reason, notice) => {
    expect(reduce(playing, { type: "ended", reason })).toEqual({ ...outside, notice });
  });

  test("rejoins a stored seat until the server resumes it", () => {
    const starting = { ...outside, connected: false, ready: false };
    const rejoining = reduce(starting, { type: "rejoining", code: "AB2C" });
    expect(rejoining).toEqual({ ...starting, rejoining: "AB2C" });
    const resumed = { type: "entered", role: Roles.PLAYER, playerId: "p1", session };
    expect(reduce(rejoining, { type: "connected", holdsSeat: true }, resumed)).toEqual(playing);
  });

  test("stops rejoining when the stored seat is gone or given up", () => {
    const starting = { ...outside, connected: false, ready: false };
    const rejoining = reduce(starting, { type: "rejoining", code: "AB2C" });
    expect(reduce(rejoining, { type: "ended", reason: SessionEndReasons.NOT_FOUND })).toEqual({
      ...starting,
      notice: "Your last session is no longer available.",
    });
    expect(reduce(rejoining, { type: "left" })).toEqual(starting);
  });

  test("a failed resume at startup leaves a notice", () => {
    const resuming = { ...outside, ready: false };
    expect(reduce(resuming, { type: "ended", reason: SessionEndReasons.NOT_FOUND })).toMatchObject({
      ready: true,
      notice: "Your last session is no longer available.",
    });
  });

  test("leaving goes back home without a notice", () => {
    expect(reduce(playing, { type: "left" })).toEqual(outside);
  });

  test("dismisses the game over screen and the notice", () => {
    const over = reduce(playing, { type: "ended", reason: SessionEndReasons.HOST_ENDED });
    expect(reduce(over, { type: "gameOverDismissed" })).toEqual(outside);
    expect(reduce({ ...outside, notice: "x" }, { type: "noticeCleared" })).toEqual(outside);
  });
});
