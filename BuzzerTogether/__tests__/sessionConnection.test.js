import AsyncStorage from "@react-native-async-storage/async-storage";
import { act } from "react";
import { AppState } from "react-native";
import { io } from "socket.io-client";
import { createRoot } from "test-renderer";

import { SessionProvider, useSession } from "../context/SessionContext";
import { ClientErrorCodes, messageForEndReason, messageForError } from "../utils/errorMessages";
import {
  ClientEvents,
  ErrorCodes,
  PROTOCOL_VERSION,
  Roles,
  RoundStatus,
  ServerEvents,
  SessionEndReasons,
} from "../utils/protocol";

jest.mock("socket.io-client", () => ({ io: jest.fn() }));
jest.mock("@react-native-async-storage/async-storage", () =>
  require("@react-native-async-storage/async-storage/jest/async-storage-mock"),
);

const SEAT_KEY = "buzzertogether.seat";
const view = {
  code: "AB2C",
  hostName: "Host",
  hostConnected: true,
  round: { status: RoundStatus.OPEN, buzzedPlayerId: null, lockedOutPlayerIds: [] },
  players: [{ id: "p1", name: "Ann", score: 2, connected: true }],
};
const joinAck = (token) => ({ role: Roles.PLAYER, playerId: "p1", token, session: view });

// The part of a socket.io-client socket the provider uses. Every emit waits in `sent` for the test to answer it.
function createFakeSocket() {
  const listeners = {};
  const socket = {
    active: false,
    connected: false,
    sent: [],
    sendBuffer: [],
    io: { engine: { close: jest.fn(() => socket.drop()) } },
    on: (event, listener) => ((listeners[event] ??= []).push(listener), socket),
    off: (event, listener) => {
      if (event) listeners[event] = listeners[event].filter((other) => other !== listener);
    },
    listenerCount: (event) => listeners[event].length,
    connect: jest.fn(() => ((socket.active = true), socket)),
    disconnect: jest.fn(() => ((socket.active = false), socket.drop(), socket)),
    timeout: () => ({
      emitWithAck: (event, payload) =>
        new Promise((resolve, reject) => socket.sent.push({ event, payload, resolve, reject })),
    }),
    receive: (event, data) => listeners[event]?.forEach((listener) => listener(data)),
    open: () => {
      socket.connected = true;
      socket.receive("connect");
    },
    // As socket.io-client does when the server's middleware refuses the handshake: it stops trying.
    refuse: (message) => {
      socket.active = false;
      socket.receive("connect_error", new Error(message));
    },
    drop: () => {
      if (!socket.connected) return;
      socket.connected = false;
      socket.receive("disconnect");
    },
  };
  return socket;
}

let root;
let socket;
const probe = jest.fn();
const current = () => probe.mock.lastCall[0]; // the latest useSession() value
function Probe() {
  probe(useSession());
  return null;
}
const start = () =>
  act(async () =>
    root.render(
      <SessionProvider>
        <Probe />
      </SessionProvider>,
    ),
  );
const appStates = (...states) =>
  act(async () => states.forEach((state) => AppState.addEventListener.mock.lastCall[1](state)));
const lastSent = () => socket.sent.at(-1);
const handshake = () => {
  const send = jest.fn();
  io.mock.lastCall[1].auth(send);
  return send.mock.lastCall[0];
};

// A player seated with this token, on a live connection.
async function join(token) {
  let result;
  await act(async () => {
    result = current().joinSession("AB2C", "Ann");
  });
  await act(async () => {
    socket.open();
    lastSent().resolve({ ok: true, ...joinAck(token) });
  });
  expect(await result).toEqual({ ok: true });
}

beforeEach(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  await AsyncStorage.clear();
  socket = createFakeSocket();
  io.mockReset().mockReturnValue(socket);
  jest.spyOn(AppState, "addEventListener").mockClear().mockReturnValue({ remove: jest.fn() });
  root = createRoot();
});
afterEach(() => act(async () => root.unmount()));

describe("a seat stored before the app restarted", () => {
  beforeEach(() => AsyncStorage.setItem(SEAT_KEY, JSON.stringify({ code: "AB2C", token: "t1" })));

  test("is resumed through the handshake", async () => {
    await start();
    expect(socket.connect).toHaveBeenCalledTimes(1);
    expect(handshake()).toMatchObject({ code: "AB2C", token: "t1" });
    expect(current().rejoining).toBe("AB2C");

    await act(async () => socket.open());
    expect(current().ready).toBe(false); // connected, but the seat is not confirmed yet
    await act(async () => socket.receive(ServerEvents.SESSION_RESUMED, joinAck("t1")));
    expect(current()).toMatchObject({ rejoining: null, ready: true, playerId: "p1", session: view });
  });

  test("is forgotten when the user gives up rejoining", async () => {
    await start();
    await act(async () => current().cancelRejoin());
    expect(current()).toMatchObject({ rejoining: null, session: null });
    expect(socket.disconnect).toHaveBeenCalled();
    expect(await AsyncStorage.getItem(SEAT_KEY)).toBeNull();
    expect(handshake().token).toBeUndefined();
  });
});

describe("a server of another protocol version", () => {
  const notice = messageForError(ErrorCodes.VERSION_MISMATCH);

  test("is told the app's version, with or without a seat", async () => {
    await start();
    expect(handshake().version).toBe(PROTOCOL_VERSION);
    await join("t1");
    expect(handshake()).toEqual({ version: PROTOCOL_VERSION, code: "AB2C", token: "t1" });
  });

  test("ends the resume of a stored seat with a notice", async () => {
    await AsyncStorage.setItem(SEAT_KEY, JSON.stringify({ code: "AB2C", token: "t1" }));
    await start();
    await act(async () => socket.refuse(ErrorCodes.VERSION_MISMATCH));
    expect(current()).toMatchObject({ rejoining: null, session: null, notice });
    expect(await AsyncStorage.getItem(SEAT_KEY)).toBeNull();
  });

  test("sends a seated player home with a notice when a reconnection is refused", async () => {
    await start();
    await join("t1");
    await act(async () => socket.drop());
    await act(async () => socket.refuse(ErrorCodes.VERSION_MISMATCH));
    expect(current()).toMatchObject({ session: null, role: null, gameOver: null, notice });
    expect(await AsyncStorage.getItem(SEAT_KEY)).toBeNull();
  });

  test("fails a join at once and drops the buffered event", async () => {
    await start();
    let result;
    await act(async () => {
      result = current().joinSession("AB2C", "Ann");
    });
    socket.sendBuffer.push(lastSent());
    await act(async () => socket.refuse(ErrorCodes.VERSION_MISMATCH));
    expect(await result).toEqual({ ok: false, code: ErrorCodes.VERSION_MISMATCH, message: notice });
    expect(current().notice).toBeNull(); // the message shows under the button pressed
    expect(socket.sendBuffer).toEqual([]);
    expect(socket.listenerCount("connect_error")).toBe(1); // only the provider's own
    await act(async () => lastSent().reject(new Error("timeout"))); // must not surface as unhandled
  });

  test("is not confused with a network failure, which is retried", async () => {
    await start();
    await join("t1");
    await act(async () => socket.drop());
    await act(async () => socket.receive("connect_error", new Error("websocket error")));
    expect(current()).toMatchObject({ session: view, notice: null });
    expect(handshake().token).toBe("t1");
  });

  test("a join waits through a network failure for the next try", async () => {
    await start();
    let result;
    await act(async () => {
      result = current().joinSession("AB2C", "Ann");
    });
    await act(async () => socket.receive("connect_error", new Error("websocket error")));
    await act(async () => {
      socket.open();
      lastSent().resolve({ ok: true, ...joinAck("t1") });
    });
    expect(await result).toEqual({ ok: true });
  });
});

describe("actions", () => {
  test("an unanswered buzz drops the dead link, and the seat stays for the next connection", async () => {
    await start();
    await join("t1");
    let buzz;
    await act(async () => {
      buzz = current().buzz();
    });
    await act(async () => lastSent().reject(new Error("timeout")));
    expect(await buzz).toMatchObject({ ok: false, code: ClientErrorCodes.SERVER_UNREACHABLE });
    expect(socket.io.engine.close).toHaveBeenCalledTimes(1);
    expect(current()).toMatchObject({ connected: false, ready: false, session: view });
    expect(handshake()).toMatchObject({ code: "AB2C", token: "t1" });
  });

  test("nothing is sent while the app knows it is offline", async () => {
    await start();
    await join("t1");
    await act(async () => socket.drop());
    const count = socket.sent.length;
    expect(await current().buzz()).toMatchObject({ ok: false, offline: true });
    expect(socket.sent).toHaveLength(count);
  });

  test("a seat the server no longer knows sends the player home", async () => {
    await start();
    await join("t1");
    await act(async () => {
      current().buzz();
    });
    await act(async () => lastSent().resolve({ ok: false, error: ErrorCodes.NOT_IN_SESSION }));
    expect(current().session).toBeNull();
    expect(current().notice).toEqual(expect.any(String));
    expect(await AsyncStorage.getItem(SEAT_KEY)).toBeNull();
  });

  test("a late answer about an old seat does not end the new one", async () => {
    await start();
    await join("t1");
    await act(async () => {
      current().buzz();
    });
    await act(async () => socket.receive(ServerEvents.SESSION_RESUMED, joinAck("t2")));
    await act(async () => lastSent().resolve({ ok: false, error: ErrorCodes.NOT_IN_SESSION }));
    expect(current().session).toEqual(view);
    expect(JSON.parse(await AsyncStorage.getItem(SEAT_KEY)).token).toBe("t2");
  });

  test("leaving frees the seat on the server and on the phone", async () => {
    await start();
    await join("t1");
    await act(async () => {
      current().leaveSession();
    });
    expect(lastSent().event).toBe(ClientEvents.LEAVE_SESSION);
    await act(async () => lastSent().resolve({ ok: true }));
    expect(current().session).toBeNull();
    expect(await AsyncStorage.getItem(SEAT_KEY)).toBeNull();
  });

  test("a player removed while confirming to leave still reads that the host removed them", async () => {
    await start();
    await join("t1");
    const { leaveSession } = current(); // the open dialog holds this one
    const count = socket.sent.length;
    await act(async () => socket.receive(ServerEvents.SESSION_ENDED, { reason: SessionEndReasons.REMOVED }));
    await act(async () => {
      leaveSession();
    });
    // What the server answers to a leave without a seat.
    await act(async () => socket.sent[count]?.resolve({ ok: false, error: ErrorCodes.NOT_IN_SESSION }));
    expect(current()).toMatchObject({
      session: null,
      notice: messageForEndReason(SessionEndReasons.REMOVED),
    });
  });
});

describe("returning to the foreground", () => {
  test("replaces the connection at once and resumes the seat", async () => {
    await start();
    await join("t1");
    socket.connect.mockClear();
    await appStates("background", "inactive", "active");
    expect(socket.disconnect).toHaveBeenCalledTimes(1);
    expect(socket.connect).toHaveBeenCalledTimes(1);
    expect(socket.active).toBe(true); // connected after the disconnect, not before
    expect(current()).toMatchObject({ ready: false, session: view });
    expect(handshake()).toMatchObject({ code: "AB2C", token: "t1" });

    await appStates("inactive", "active"); // the earlier background is spent
    expect(socket.connect).toHaveBeenCalledTimes(1);
  });

  test("keeps the connection when the app was only inactive", async () => {
    await start();
    await join("t1");
    await appStates("inactive", "active");
    expect(socket.disconnect).not.toHaveBeenCalled();
    expect(current().ready).toBe(true);
  });

  test("leaves a join in flight alone", async () => {
    await start();
    await act(async () => {
      current().joinSession("AB2C", "Ann");
    });
    await appStates("background", "active");
    expect(socket.disconnect).not.toHaveBeenCalled();
    expect(socket.connect).toHaveBeenCalledTimes(1);
  });

  test("is no longer watched once the provider is gone", async () => {
    await start();
    const { remove } = AppState.addEventListener.mock.results.at(-1).value;
    await act(async () => root.render(<></>));
    expect(remove).toHaveBeenCalledTimes(1);
  });
});

describe("a join whose first answer was lost", () => {
  const refuse = () =>
    act(async () => lastSent().resolve({ ok: false, error: ErrorCodes.ALREADY_IN_SESSION }));

  test("is sent again once, on a new connection", async () => {
    await start();
    let result;
    await act(async () => {
      result = current().joinSession("AB2C", "Ann");
    });
    await refuse();
    expect(socket.disconnect).toHaveBeenCalledTimes(1);
    expect(socket.connect).toHaveBeenCalledTimes(2);
    expect(socket.sent).toHaveLength(2);
    await act(async () => lastSent().resolve({ ok: true, ...joinAck("t1") }));
    expect(await result).toEqual({ ok: true });
  });

  test("gives up when the second try is refused too", async () => {
    await start();
    let result;
    await act(async () => {
      result = current().joinSession("AB2C", "Ann");
    });
    await refuse();
    await refuse();
    expect(await result).toMatchObject({ ok: false, code: ErrorCodes.ALREADY_IN_SESSION });
    expect(socket.sent).toHaveLength(2);
  });
});
