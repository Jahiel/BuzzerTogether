import { act } from "react";
import { AccessibilityInfo } from "react-native";
import { createRoot } from "test-renderer";

import { useSession } from "../context/SessionContext";
import GameRoomScreen from "../screens/GameRoomScreen";
import { confirm } from "../utils/confirm";
import { Roles, RoundStatus, SessionEndReasons } from "../utils/protocol";

jest.mock("../context/SessionContext", () => ({ useSession: jest.fn() }));
jest.mock("expo-keep-awake", () => ({ useKeepAwake: () => {} }));
jest.mock("../utils/confirm", () => ({ confirm: jest.fn() }));
jest.mock("../utils/feedback", () => ({ useHostFeedback: () => {}, usePlayerFeedback: () => {} }));

const REMOVE = "Remove 1 point from Bob";
const ADD = "Add 1 point to Bob";
const REMOVE_PLAYER = "Remove Bob from the game";
const touchTarget = { measure: () => {} };
const activation = { currentTarget: touchTarget, target: touchTarget, nativeEvent: {} };
const adjustScore = jest.fn();
const removePlayer = jest.fn();
const restartSession = jest.fn();

let root;
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  jest.useFakeTimers();
  adjustScore.mockClear();
  removePlayer.mockReset().mockResolvedValue({ ok: true });
  restartSession.mockReset().mockResolvedValue({ ok: true });
  confirm.mockReset().mockResolvedValue(true);
  root = createRoot();
});
afterEach(async () => {
  await act(async () => root.unmount());
  jest.useRealTimers();
});

const wait = (ms) => act(async () => jest.advanceTimersByTime(ms));

function show({ ann = 1, bob = 1, bobConnected = true, ...value } = {}) {
  const round = { status: RoundStatus.CLOSED, buzzedPlayerId: null, lockedOutPlayerIds: [] };
  const players = [
    { id: "p1", name: "Ann", score: ann, connected: true },
    { id: "p2", name: "Bob", score: bob, connected: bobConnected },
  ].sort((a, b) => b.score - a.score);
  const session = { code: "AB2C", hostName: "Host", hostConnected: true, round, players };
  const host = { ready: true, role: Roles.HOST, playerId: null, session };
  useSession.mockReturnValue({ ...host, adjustScore, removePlayer, restartSession, ...value });
  return act(async () => root.render(<GameRoomScreen />));
}

function find(label, node = root.container) {
  if (node.props?.accessibilityLabel === label) return node;
  for (const child of node.children ?? []) {
    const found = find(label, child);
    if (found) return found;
  }
  return null;
}
const press = (label) => act(async () => find(label).props.onClick(activation));

test("a tap on a row opens its actions outside the row, another tap closes them", async () => {
  await show();
  await wait(400);
  expect(find(ADD)).toBeNull();
  expect(find("1. Bob, 1 point").props.accessibilityState.expanded).toBe(false);
  await press("1. Bob, 1 point");
  const row = find("1. Bob, 1 point");
  expect(row.props.accessibilityState.expanded).toBe(true);
  expect(find(ADD, row)).toBeNull();
  expect(find("Add 1 point to Ann")).toBeNull();
  await wait(400);
  await press(ADD);
  await press(REMOVE);
  expect(adjustScore.mock.calls).toEqual([
    ["p2", 1],
    ["p2", -1],
  ]);
  await press("1. Bob, 1 point");
  expect(find(ADD)).toBeNull();
});

test("the selection follows the player, and a tap right after the rows moved is ignored", async () => {
  await show();
  await wait(400);
  await press("1. Bob, 1 point");
  await show({ bob: 2 });
  await wait(399);
  await press("2. Ann, 1 point");
  expect(find(ADD)).not.toBeNull();
  await wait(1);
  await press("2. Ann, 1 point");
  expect(find(ADD)).toBeNull();
  expect(find("Add 1 point to Ann")).not.toBeNull();
});

test("a double tap on a row does not hit the buttons that open under the finger", async () => {
  await show();
  await wait(400);
  await press("1. Ann, 1 point");
  await wait(400);
  await press("1. Bob, 1 point"); // closes Ann's buttons, so Bob's row moves up
  await wait(399);
  await press(ADD);
  expect(adjustScore).not.toHaveBeenCalled();
  await wait(1);
  await press(ADD);
  expect(adjustScore).toHaveBeenCalledTimes(1);
});

test("the rows are guarded in the order shown, which can differ from the server's", async () => {
  const round = { status: RoundStatus.CLOSED, buzzedPlayerId: null, lockedOutPlayerIds: [] };
  const showUnsorted = (bob) => {
    const players = [
      { id: "p2", name: "Bob", score: bob, connected: true },
      { id: "p1", name: "Ann", score: 1, connected: true },
    ];
    return show({ session: { code: "AB2C", hostName: "Host", hostConnected: true, round, players } });
  };
  await showUnsorted(1); // shown as Ann, Bob
  await wait(400);
  await showUnsorted(2); // shown as Bob, Ann
  await press("2. Ann, 1 point");
  expect(find("Add 1 point to Ann")).toBeNull();
});

test("a player, even offline, is removed only once the host confirms their name", async () => {
  const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility");
  await show({ bobConnected: false });
  await wait(400);
  await press("1. Bob, 1 point, offline");
  await press(REMOVE_PLAYER);
  expect(confirm).not.toHaveBeenCalled(); // a double tap on the row
  await wait(400);
  confirm.mockResolvedValueOnce(false);
  await press(REMOVE_PLAYER);
  expect(confirm.mock.lastCall[0].message).toContain("Remove Bob");
  expect(removePlayer).not.toHaveBeenCalled();
  removePlayer.mockResolvedValueOnce({ ok: false });
  await press(REMOVE_PLAYER);
  expect(removePlayer).toHaveBeenCalledWith("p2");
  expect(announce).not.toHaveBeenCalledWith("Bob was removed.");
  await press(REMOVE_PLAYER);
  expect(announce).toHaveBeenCalledWith("Bob was removed.");
  announce.mockRestore();
});

test("a new game starts only once the host confirms", async () => {
  const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility");
  const started = "New game. Every score is back to 0.";
  await show();
  await press("New game");
  expect(confirm).not.toHaveBeenCalled(); // a double tap on "Correct +1" or "Close buzzers"
  await wait(400);
  confirm.mockResolvedValueOnce(false);
  await press("New game");
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(restartSession).not.toHaveBeenCalled();
  restartSession.mockResolvedValueOnce({ ok: false });
  await press("New game");
  expect(restartSession).toHaveBeenCalledTimes(1);
  expect(announce).not.toHaveBeenCalledWith(started);
  await press("New game");
  expect(announce).toHaveBeenCalledWith(started);
  announce.mockRestore();
});

test("a new game is offered to the host only, between questions, once someone has points", async () => {
  await show({ ann: 0, bob: 1 });
  expect(find("New game")).not.toBeNull();
  await show({ ready: false });
  expect(find("New game").props.accessibilityState.disabled).toBe(true);
  await show({ ann: 0, bob: 0 });
  expect(find("New game")).toBeNull();
  const { session } = useSession();
  const players = session.players.map((player) => ({ ...player, score: 1 }));
  const open = { ...session.round, status: RoundStatus.OPEN };
  await show({ session: { ...session, players, round: open } });
  expect(find("New game")).toBeNull();
  await show({ role: Roles.PLAYER, playerId: "p1" });
  expect(find("New game")).toBeNull();
});

test("a tap right after the New game button moved the scoreboard is ignored", async () => {
  await show({ ann: 0, bob: 0 });
  await wait(400);
  await press("1. Bob, 0 points");
  await wait(400);
  await show({ ann: 0, bob: 0, bobConnected: false }); // nothing moved
  await press(ADD);
  expect(adjustScore).toHaveBeenCalledTimes(1);
  await show({ ann: 1, bob: 0 }); // New game appears, the order stays
  await wait(399);
  await press(ADD);
  await press("2. Bob, 0 points");
  expect(adjustScore).toHaveBeenCalledTimes(1);
  expect(find(ADD)).not.toBeNull();
  await wait(1);
  await press(ADD);
  expect(adjustScore).toHaveBeenCalledTimes(2);
});

test("no point can be removed at 0, and no action works while reconnecting", async () => {
  await show({ bob: 0 });
  await wait(400);
  await press("2. Bob, 0 points");
  expect(find(REMOVE).props.accessibilityState.disabled).toBe(true);
  expect(find(ADD).props.accessibilityState.disabled).toBe(false);
  await show({ bob: 1, ready: false });
  expect(find(REMOVE).props.accessibilityState.disabled).toBe(true);
  expect(find(ADD).props.accessibilityState.disabled).toBe(true);
  expect(find(REMOVE_PLAYER).props.accessibilityState.disabled).toBe(true);
});

test("the rows of a player's phone and of the final scores are not buttons", async () => {
  const expectPlainRow = (label) => {
    expect(find(label).props.accessibilityRole).toBeUndefined();
    expect(find(label).props.onClick).toBeUndefined();
  };
  await show({ role: Roles.PLAYER, playerId: "p1" });
  expectPlainRow("1. Bob, 1 point");
  const { session } = useSession();
  await show({
    session: null,
    gameOver: { reason: SessionEndReasons.HOST_ENDED, playerId: null, session },
  });
  expectPlainRow("1. Bob, 1 point");
});
