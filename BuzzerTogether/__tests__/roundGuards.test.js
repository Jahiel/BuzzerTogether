import { act } from "react";
import { Platform, StyleSheet } from "react-native";
import { createRoot } from "test-renderer";

import BuzzerButton from "../components/BuzzerButton";
import { useSession } from "../context/SessionContext";
import GameRoomScreen from "../screens/GameRoomScreen";
import { Roles, RoundStatus } from "../utils/protocol";
import { colors } from "../utils/theme";

jest.mock("../context/SessionContext", () => ({ useSession: jest.fn() }));
jest.mock("expo-keep-awake", () => ({ useKeepAwake: () => {} }));
jest.mock("../utils/feedback", () => ({ useHostFeedback: () => {} }));

const touchTarget = { measure: () => {} };
const touch = {
  currentTarget: touchTarget,
  target: touchTarget,
  persist: () => {},
  nativeEvent: { touches: [], changedTouches: [{ pageX: 0, pageY: 0 }], pageX: 0, pageY: 0 },
};
// TalkBack activates through a click event, without a touch.
const activation = { currentTarget: touchTarget, target: touchTarget, nativeEvent: {} };

let root;
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  root = createRoot();
});
afterEach(() => act(async () => root.unmount()));

const render = (element) => act(async () => root.render(element));

function findByLabel(node, label) {
  if (node.props?.accessibilityLabel === label) return node;
  for (const child of node.children ?? []) {
    const found = findByLabel(child, label);
    if (found) return found;
  }
  return null;
}
const send = (label, handler, event) =>
  act(async () => findByLabel(root.container, label).props[handler](event));
const pressDown = (label) => send(label, "onResponderGrant", touch);
const release = (label) => send(label, "onResponderRelease", touch);

describe("BuzzerButton", () => {
  test("buzzes at touch-down and not again on release", async () => {
    const buzz = jest.fn();
    await render(<BuzzerButton mode="open" onPress={buzz} />);
    await pressDown("Buzz");
    expect(buzz).toHaveBeenCalledTimes(1);
    await release("Buzz");
    expect(buzz).toHaveBeenCalledTimes(1);
  });

  // After a network stall, "lost" and the next "open" can reach React in one batch: no mode change is seen.
  test("every new press buzzes while the buzzer stays open", async () => {
    const buzz = jest.fn();
    await render(<BuzzerButton mode="open" onPress={buzz} />);
    await pressDown("Buzz");
    await release("Buzz");
    await pressDown("Buzz");
    await release("Buzz");
    expect(buzz).toHaveBeenCalledTimes(2);
  });

  test("a finger held since a lost round does not buzz when it lifts in the next one", async () => {
    const buzz = jest.fn();
    await render(<BuzzerButton mode="open" onPress={buzz} />);
    await pressDown("Buzz");
    await render(<BuzzerButton mode="lost" buzzedName="Ann" onPress={buzz} />);
    await render(<BuzzerButton mode="open" onPress={buzz} />);
    await release("Buzz");
    expect(buzz).toHaveBeenCalledTimes(1);
  });

  test("a screen reader activation buzzes without a touch", async () => {
    const buzz = jest.fn();
    await render(<BuzzerButton mode="open" onPress={buzz} />);
    await send("Buzz", "onClick", activation);
    expect(buzz).toHaveBeenCalledTimes(1);
  });
});

describe("a tap made too early", () => {
  const WAITING = "Buzzer, Waiting for the host to open the buzzers";
  const TOO_EARLY = "Buzzer, Too early! Wait for the buzzers.";
  const PENALIZED = "Buzzer, Too early!";
  const buzz = jest.fn();
  const show = (mode) => render(<BuzzerButton mode={mode} onPress={buzz} />);
  const pass = (ms) => act(async () => jest.advanceTimersByTime(ms));
  const button = (label) => findByLabel(root.container, label)?.props;
  const faceColor = (label) => StyleSheet.flatten(button(label).style).backgroundColor;

  // As React Native does it: every touch asks the parents first, and a disabled Pressable refuses it.
  async function touchDown(label) {
    const { parent } = findByLabel(root.container, label);
    await act(async () => {
      expect(parent.props.onStartShouldSetResponderCapture(touch)).toBe(false);
    });
    if (button(label)?.onStartShouldSetResponder()) await pressDown(label);
  }

  beforeEach(() => {
    jest.useFakeTimers();
    buzz.mockClear();
  });
  afterEach(() => jest.useRealTimers());

  test("shows the penalty while waiting, then the usual caption", async () => {
    await show("waiting");
    await touchDown(WAITING);
    expect(button(TOO_EARLY).accessibilityState.disabled).toBe(true);
    await pass(749);
    expect(button(TOO_EARLY)).toBeDefined();
    await pass(1);
    expect(button(WAITING).accessibilityState.disabled).toBe(true);
  });

  test("blocks the open buzzer until 750 ms after the last early touch", async () => {
    await show("waiting");
    await touchDown(WAITING);
    await pass(500);
    await touchDown(TOO_EARLY);
    await show("open");
    await pass(700);
    expect(button(PENALIZED).accessibilityState.disabled).toBe(true);
    expect(faceColor(PENALIZED)).toBe(colors.idle);
    await touchDown(PENALIZED); // does not extend the penalty
    expect(buzz).not.toHaveBeenCalled();
    await pass(50);
    expect(faceColor("Buzz")).toBe(colors.buzzer);
    await touchDown("Buzz");
    expect(buzz).toHaveBeenCalledTimes(1);
  });

  test("no penalty is left when the buzzers open late enough", async () => {
    await show("waiting");
    await touchDown(WAITING);
    await pass(750);
    await show("open");
    await touchDown("Buzz");
    expect(buzz).toHaveBeenCalledTimes(1);
  });

  test("a finger held since before the opening does not buzz, a new press does", async () => {
    await show("waiting");
    await touchDown(WAITING);
    await show("open");
    await pass(750);
    await release("Buzz");
    expect(buzz).not.toHaveBeenCalled();
    await touchDown("Buzz");
    expect(buzz).toHaveBeenCalledTimes(1);
  });

  test("on the web, the click that ends a held touch does not buzz", async () => {
    const platform = jest.replaceProperty(Platform, "OS", "web");
    await show("waiting");
    await touchDown(WAITING);
    await show("open");
    await pass(750);
    await send("Buzz", "onClick", activation);
    platform.restore();
    expect(buzz).not.toHaveBeenCalled();
  });

  test("on the web, a screen reader activation buzzes after an early tap that has ended", async () => {
    const platform = jest.replaceProperty(Platform, "OS", "web");
    await show("waiting");
    await touchDown(WAITING);
    await act(async () => findByLabel(root.container, TOO_EARLY).parent.props.onPointerUp());
    await pass(750);
    await show("open");
    await send("Buzz", "onClick", activation);
    platform.restore();
    expect(buzz).toHaveBeenCalledTimes(1);
  });

  test("a screen reader activation while waiting is ignored without a penalty", async () => {
    await show("waiting");
    await send(WAITING, "onClick", activation); // TalkBack
    await act(async () => button(WAITING).onAccessibilityTap()); // VoiceOver
    await show("open");
    expect(button("Buzz").onAccessibilityTap).toBeUndefined();
    await send("Buzz", "onClick", activation);
    expect(buzz).toHaveBeenCalledTimes(1);
  });
});

describe("host round controls", () => {
  const judge = jest.fn();
  const players = ["p1", "p2"].map((id) => ({ id, name: id, score: 0, connected: true }));
  function showBuzz(buzzedPlayerId) {
    const round = { status: RoundStatus.BUZZED, buzzedPlayerId, lockedOutPlayerIds: [] };
    const session = { code: "AB2C", hostName: "Host", hostConnected: true, round, players };
    useSession.mockReturnValue({ ready: true, role: Roles.HOST, playerId: null, session, judge });
    return render(<GameRoomScreen />);
  }
  const tapWrong = async () => {
    await pressDown("Wrong");
    await release("Wrong");
  };

  test("a double tap on Wrong does not judge the player who buzzes right after", async () => {
    let now = 10_000;
    jest.spyOn(Date, "now").mockImplementation(() => now);
    await showBuzz("p1");
    now += 1000;
    await tapWrong();
    expect(judge).toHaveBeenCalledTimes(1);
    await showBuzz("p2"); // the "open" view between the two was batched away
    now += 200;
    await tapWrong();
    expect(judge).toHaveBeenCalledTimes(1);
    now += 400;
    await tapWrong();
    expect(judge).toHaveBeenCalledTimes(2);
    jest.restoreAllMocks();
  });
});
