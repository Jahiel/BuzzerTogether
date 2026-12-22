import { setAudioModeAsync, useAudioPlayer } from "expo-audio";
import { act } from "react";
import { Vibration } from "react-native";
import { createRoot } from "test-renderer";

import { useSession } from "../context/SessionContext";
import GameRoomScreen from "../screens/GameRoomScreen";
import { useHostFeedback, usePlayerFeedback } from "../utils/feedback";
import { Roles, RoundStatus } from "../utils/protocol";

jest.mock("expo-audio", () => ({ setAudioModeAsync: jest.fn(), useAudioPlayer: jest.fn() }));
jest.mock("expo-keep-awake", () => ({ useKeepAwake: () => {} }));
jest.mock("../context/SessionContext", () => ({ useSession: jest.fn() }));

let root;
let player;
const vibrate = jest.spyOn(Vibration, "vibrate");

function Player({ mode }) {
  usePlayerFeedback(mode);
  return null;
}
function Host({ buzzed }) {
  useHostFeedback(buzzed);
  return null;
}
const showPlayer = (mode) => act(async () => root.render(<Player mode={mode} />));
const showHost = (buzzed) => act(async () => root.render(<Host buzzed={buzzed} />));

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  vibrate.mockReset();
  player = {
    currentTime: 0,
    pause: jest.fn(),
    seekTo: jest.fn().mockResolvedValue(),
    play: jest.fn(),
  };
  useAudioPlayer.mockReset().mockReturnValue(player);
  setAudioModeAsync.mockReset().mockResolvedValue();
  root = createRoot();
});
afterEach(() => act(async () => root.unmount()));

describe("a player's phone", () => {
  test("pulses when the buzzers open, longer when the player is first", async () => {
    await showPlayer("waiting");
    await showPlayer("open");
    expect(vibrate.mock.calls).toEqual([[expect.any(Number)]]);
    await showPlayer("won");
    expect(vibrate.mock.calls.slice(1)).toEqual([[expect.any(Array)]]);
  });

  test.each(["open", "won"])("stays still when it enters the room on %s", async (mode) => {
    await showPlayer(mode);
    await showPlayer(mode);
    expect(vibrate).not.toHaveBeenCalled();
  });

  test("stays still for every other mode", async () => {
    await showPlayer("open");
    for (const mode of ["lost", "lockedOut", "waiting", "offline"]) await showPlayer(mode);
    expect(vibrate).not.toHaveBeenCalled();
  });

  test("after a reconnection, pulses only for what changed meanwhile", async () => {
    await showPlayer("open");
    await showPlayer("offline");
    await showPlayer("open");
    expect(vibrate).not.toHaveBeenCalled();
    await showPlayer("waiting");
    await showPlayer("offline");
    await showPlayer("open");
    expect(vibrate).toHaveBeenCalledTimes(1);
  });

  test("never loads the sound", async () => {
    await showPlayer("open");
    expect(useAudioPlayer).not.toHaveBeenCalled();
  });
});

describe("the host's phone", () => {
  test("pulses and sounds once per buzz", async () => {
    await showHost(null);
    await showHost("p1");
    await showHost("p1");
    expect(vibrate).toHaveBeenCalledTimes(1);
    expect(player.play).toHaveBeenCalledTimes(1);
    await showHost("p2"); // the state in between was never drawn
    await showHost(null);
    expect(vibrate).toHaveBeenCalledTimes(2);
    expect(player.play).toHaveBeenCalledTimes(2);
  });

  test("stays quiet when it enters the room after the buzz", async () => {
    await showHost("p1");
    expect(vibrate).not.toHaveBeenCalled();
    expect(player.play).not.toHaveBeenCalled();
  });

  test("follows the silent switch", async () => {
    await showHost(null);
    expect(setAudioModeAsync).toHaveBeenCalledWith(
      expect.objectContaining({ playsInSilentMode: false }),
    );
  });

  test("rewinds a sound already played, paused so that the seek cannot start it", async () => {
    const calls = [];
    for (const name of ["pause", "seekTo", "play"]) {
      player[name].mockImplementation(async () => calls.push(name));
    }
    await showHost(null);
    await showHost("p1");
    player.currentTime = 0.45;
    await showHost("p2");
    expect(calls).toEqual(["play", "pause", "seekTo", "play"]);
  });

  test("survives audio errors", async () => {
    setAudioModeAsync.mockRejectedValue(new Error("no audio session"));
    player.play.mockImplementation(() => {
      throw new Error("no audio device");
    });
    await showHost(null);
    await showHost("p1");
    player.currentTime = 0.45;
    player.seekTo.mockRejectedValue(new Error("released"));
    await showHost("p2");
    expect(vibrate).toHaveBeenCalledTimes(2);
  });
});

describe("the game room", () => {
  const { CLOSED, OPEN, BUZZED } = RoundStatus;
  const players = [{ id: "p1", name: "Ann", score: 0, connected: true }];
  function showRoom(role, status, ready = true) {
    const buzzedPlayerId = status === BUZZED ? "p1" : null;
    const round = { status, buzzedPlayerId, lockedOutPlayerIds: [] };
    const session = { code: "AB2C", hostName: "Host", hostConnected: true, round, players };
    const playerId = role === Roles.PLAYER ? "p1" : null;
    useSession.mockReturnValue({ ready, role, playerId, session });
    return act(async () => root.render(<GameRoomScreen />));
  }

  test("a player feels the opening and their own buzz, not a reconnection", async () => {
    await showRoom(Roles.PLAYER, CLOSED);
    await showRoom(Roles.PLAYER, OPEN);
    expect(vibrate).toHaveBeenCalledTimes(1);
    await showRoom(Roles.PLAYER, OPEN, false);
    await showRoom(Roles.PLAYER, OPEN);
    expect(vibrate).toHaveBeenCalledTimes(1);
    await showRoom(Roles.PLAYER, BUZZED);
    expect(vibrate).toHaveBeenCalledTimes(2);
    expect(player.play).not.toHaveBeenCalled();
  });

  test("the host feels and hears the buzz only", async () => {
    await showRoom(Roles.HOST, CLOSED);
    await showRoom(Roles.HOST, OPEN);
    expect(vibrate).not.toHaveBeenCalled();
    await showRoom(Roles.HOST, BUZZED);
    expect(vibrate).toHaveBeenCalledTimes(1);
    expect(player.play).toHaveBeenCalledTimes(1);
  });
});
