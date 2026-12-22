import AsyncStorage from "@react-native-async-storage/async-storage";
import { createContext, useCallback, useContext, useEffect, useReducer, useRef, useState } from "react";
import { AppState } from "react-native";
import { io } from "socket.io-client";

import { normalizeCode } from "../utils/codeInput";
import { SERVER_URL } from "../utils/config";
import { ClientErrorCodes, messageForEndReason, messageForError } from "../utils/errorMessages";
import {
  ClientEvents,
  ErrorCodes,
  Limits,
  PROTOCOL_VERSION,
  Roles,
  ServerEvents,
  SessionEndReasons,
} from "../utils/protocol";

const NICKNAME_KEY = "buzzertogether.nickname";
const SEAT_KEY = "buzzertogether.seat"; // { code, token, role, playerId }
const ACK_TIMEOUT_MS = 5000;

// Ends that leave final scores to show; any other end goes back to Home with a notice.
const GAME_OVER_REASONS = [SessionEndReasons.HOST_ENDED, SessionEndReasons.EXPIRED];
// Ack errors meaning the server no longer knows our seat.
const SEAT_GONE_ERRORS = [ErrorCodes.SESSION_NOT_FOUND, ErrorCodes.NOT_IN_SESSION];

const OK = Object.freeze({ ok: true });
// Temporary: the seat is kept and the next reconnection resumes it.
const OFFLINE = Object.freeze({
  ok: false,
  offline: true,
  code: ClientErrorCodes.SERVER_UNREACHABLE,
  message: messageForError(ClientErrorCodes.SERVER_UNREACHABLE),
});
// Codes come from the network: one outside the protocol (a wrong server version) becomes undefined.
const KNOWN_CODES = new Set([...Object.values(ErrorCodes), ...Object.values(ClientErrorCodes)]);
const failure = (code) => ({
  ok: false,
  code: KNOWN_CODES.has(code) ? code : undefined,
  message: messageForError(code),
});

// A failed write only costs the resume after an app restart: never block the game on storage.
const ignoreStorageError = () => {};

// Same whitespace and length rules as the server, which stays the judge.
function normalizeName(name) {
  return String(name ?? "").normalize("NFC").replace(/\s+/g, " ").trim();
}

function isValidName(name) {
  const length = [...name].length; // code points, as the server counts them
  return length >= 1 && length <= Limits.NAME_MAX_LENGTH;
}

// Light shape checks on server data: they reject a wrong server or protocol version
// before the screens dereference it.
function isSessionView(view) {
  return (
    typeof view?.code === "string" &&
    Array.isArray(view.players) &&
    Array.isArray(view.round?.lockedOutPlayerIds)
  );
}

function isJoinAck(data) {
  return (
    Object.values(Roles).includes(data?.role) &&
    typeof data.token === "string" &&
    isSessionView(data.session)
  );
}

function parseSeat(json) {
  try {
    const seat = JSON.parse(json);
    return typeof seat?.code === "string" && typeof seat.token === "string" ? seat : null;
  } catch {
    return null;
  }
}

const initialRoom = {
  connected: false,
  ready: false, // connected, and the seat we hold (if any) is bound on this connection
  rejoining: null, // code of the stored seat while its resume at startup is pending
  role: null,
  playerId: null,
  session: null,
  gameOver: null, // { reason, session, playerId } after HOST_ENDED or EXPIRED
  notice: null, // message for Home after any other end
};

export function roomReducer(room, action) {
  switch (action.type) {
    case "connected":
      // Holding a seat, wait for the server to confirm it on this connection.
      return { ...room, connected: true, ready: !action.holdsSeat };
    case "disconnected":
      return { ...room, connected: false, ready: false };
    case "rejoining":
      return { ...room, rejoining: action.code };
    case "entered": // created, joined or resumed on the current connection
      return {
        ...room,
        ready: true,
        rejoining: null,
        role: action.role,
        playerId: action.playerId,
        session: action.session,
        gameOver: null,
        notice: null,
      };
    case "state":
      // A view arriving before we entered or after we left is stale.
      return room.role ? { ...room, session: action.session } : room;
    case "ended": {
      const outside = {
        ...room,
        ready: room.connected,
        rejoining: null,
        role: null,
        playerId: null,
        session: null,
      };
      if (GAME_OVER_REASONS.includes(action.reason) && room.session) {
        const gameOver = { reason: action.reason, session: room.session, playerId: room.playerId };
        return { ...outside, gameOver };
      }
      // Already showing the final scores: the server echoes the end the host triggered.
      if (room.gameOver) return room;
      return { ...outside, notice: messageForEndReason(action.reason) };
    }
    case "left": // left a session, gave up rejoining one, or was refused by the server (with a notice)
      return {
        ...room,
        ready: room.connected,
        rejoining: null,
        role: null,
        playerId: null,
        session: null,
        notice: action.notice ?? room.notice,
      };
    case "gameOverDismissed":
      return { ...room, gameOver: null };
    case "noticeCleared":
      return { ...room, notice: null };
    default:
      throw new Error(`Unknown room action: ${action.type}`);
  }
}

const SessionContext = createContext(null);

export function SessionProvider({ children }) {
  const [restoring, setRestoring] = useState(true);
  const [nickname, setNickname] = useState("");
  const [room, dispatch] = useReducer(roomReducer, initialRoom);
  const socketRef = useRef(null);
  // The seat we hold, mirrored in storage. A ref: the handshake auth reads it on every reconnection.
  const seatRef = useRef(null);

  const enterSession = useCallback(({ role, playerId, token, session }) => {
    seatRef.current = { code: session.code, token, role, playerId };
    AsyncStorage.setItem(SEAT_KEY, JSON.stringify(seatRef.current)).catch(ignoreStorageError);
    dispatch({ type: "entered", role, playerId, session });
  }, []);

  const forgetSeat = useCallback(() => {
    seatRef.current = null;
    AsyncStorage.removeItem(SEAT_KEY).catch(ignoreStorageError);
  }, []);

  const endSession = useCallback(
    (reason) => {
      forgetSeat();
      dispatch({ type: "ended", reason });
      if (GAME_OVER_REASONS.includes(reason)) socketRef.current?.disconnect();
    },
    [forgetSeat],
  );

  useEffect(() => {
    if (!SERVER_URL) return undefined;
    const socket = io(SERVER_URL, {
      transports: ["websocket"],
      autoConnect: false,
      reconnectionDelayMax: 2000,
      // Runs on every (re)connection: the server re-binds our seat inside the handshake,
      // before it handles any event buffered while we were offline.
      auth: (send) =>
        send({
          version: PROTOCOL_VERSION,
          code: seatRef.current?.code,
          token: seatRef.current?.token,
        }),
    });
    socket.on("connect", () => dispatch({ type: "connected", holdsSeat: seatRef.current !== null }));
    socket.on("disconnect", () => dispatch({ type: "disconnected" }));
    // Any other connect_error is a network failure, which socket.io-client retries on its own.
    socket.on("connect_error", ({ message }) => {
      if (message !== ErrorCodes.VERSION_MISMATCH) return;
      socket.sendBuffer = []; // or a later connection would send what this one was refused
      if (!seatRef.current) return; // a create or join in flight reports it itself (see enter)
      forgetSeat();
      dispatch({ type: "left", notice: messageForError(message) });
    });
    socket.on(ServerEvents.SESSION_STATE, (session) => {
      if (isSessionView(session)) dispatch({ type: "state", session });
    });
    socket.on(ServerEvents.SESSION_RESUMED, (data) => {
      if (isJoinAck(data)) enterSession(data);
    });
    // Holding no seat, an end can only come from a stray binding (see enter): not our session.
    socket.on(ServerEvents.SESSION_ENDED, (data) => {
      if (seatRef.current) endSession(data?.reason);
    });
    // "inactive" alone (the iOS notification center) does not suspend the app: only "background" counts.
    let wasInBackground = false;
    const appState = AppState.addEventListener("change", (state) => {
      if (state === "background") wasInBackground = true;
      if (state !== "active" || !wasInBackground) return;
      wasInBackground = false;
      // The link may be dead but still look alive, and connect() alone does nothing while a reconnect is
      // pending. Holding no seat, leave the socket alone: a create or join may be in flight.
      if (seatRef.current) socket.disconnect().connect();
    });
    socketRef.current = socket;
    return () => {
      appState.remove();
      socketRef.current = null;
      socket.off();
      socket.disconnect();
    };
  }, [enterSession, endSession, forgetSeat]);

  useEffect(() => {
    let cancelled = false;
    Promise.all([AsyncStorage.getItem(NICKNAME_KEY), AsyncStorage.getItem(SEAT_KEY)])
      .then(([storedNickname, storedSeat]) => {
        if (cancelled) return;
        if (storedNickname) setNickname(storedNickname);
        seatRef.current = parseSeat(storedSeat);
        if (seatRef.current && socketRef.current) {
          // Until session:resumed or session:ended: Home would let the user start another game meanwhile.
          dispatch({ type: "rejoining", code: seatRef.current.code });
          socketRef.current.connect(); // the handshake resumes the seat
        }
      })
      .catch(ignoreStorageError) // unreadable storage: start fresh rather than block the app
      .finally(() => {
        if (!cancelled) setRestoring(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Create and join: the socket connects on demand and holds the event until it is connected.
  async function enter(event, payload, isRetry = false) {
    const socket = socketRef.current;
    if (!socket) return failure(ClientErrorCodes.SERVER_NOT_CONFIGURED);
    if (!socket.active) socket.connect();
    let onConnectError;
    // A refused handshake is final and no ack will come: do not wait for the timeout.
    const refusal = new Promise((resolve) => {
      onConnectError = ({ message }) => {
        if (message === ErrorCodes.VERSION_MISMATCH) resolve({ ok: false, error: message });
      };
    });
    socket.on("connect_error", onConnectError);
    let ack;
    try {
      ack = await Promise.race([
        socket.timeout(ACK_TIMEOUT_MS).emitWithAck(event, payload),
        refusal,
      ]);
    } catch {
      return failure(ClientErrorCodes.SERVER_UNREACHABLE);
    } finally {
      socket.off("connect_error", onConnectError);
    }
    // Holding no seat, this connection is still bound to the seat of a create or join whose ack
    // timed out. A new connection drops that binding (the stray seat goes offline): send again once.
    if (ack?.error === ErrorCodes.ALREADY_IN_SESSION && !seatRef.current && !isRetry) {
      socket.disconnect();
      return enter(event, payload, true);
    }
    if (!ack?.ok || !isJoinAck(ack)) return failure(ack?.error);
    setNickname(payload.name);
    AsyncStorage.setItem(NICKNAME_KEY, payload.name).catch(ignoreStorageError);
    enterSession(ack);
    return OK;
  }

  // Game actions are not sent while the app knows it is offline, so a stale buzz stays out of later
  // rounds. A tap just after the device slept past the heartbeat still looks connected: socket.io-client
  // queues it and sends it after the reconnect (the seat resumes first), or drops it at the ack timeout.
  async function sendAction(event, payload) {
    const socket = socketRef.current;
    if (!room.ready || !socket?.connected) return OFFLINE;
    // The seat ended while a confirm dialog was open: the notice its end chose must stay.
    if (!seatRef.current) return OFFLINE;
    const { token } = seatRef.current; // the seat this action is for
    let ack;
    try {
      ack = await socket.timeout(ACK_TIMEOUT_MS).emitWithAck(event, payload);
    } catch {
      // No ack: the link may be dead long before the heartbeat notices. Dropping it shows Reconnecting
      // now, and the handshake resumes the seat. Not when already disconnected: a reconnect is under way.
      if (socket.connected) socket.io.engine?.close();
      return OFFLINE;
    }
    if (ack?.ok) return OK;
    // A seat already replaced or ended keeps the notice its end chose.
    if (SEAT_GONE_ERRORS.includes(ack?.error) && seatRef.current?.token === token) {
      endSession(SessionEndReasons.NOT_FOUND);
    }
    return failure(ack?.error);
  }

  async function createSession(name) {
    const cleanName = normalizeName(name);
    if (!isValidName(cleanName)) return failure(ErrorCodes.INVALID_NAME);
    return enter(ClientEvents.CREATE_SESSION, { name: cleanName });
  }

  async function joinSession(code, name) {
    const cleanName = normalizeName(name);
    if (!isValidName(cleanName)) return failure(ErrorCodes.INVALID_NAME);
    const cleanCode = normalizeCode(code);
    if (cleanCode.length !== Limits.CODE_LENGTH) return failure(ErrorCodes.INVALID_CODE);
    return enter(ClientEvents.JOIN_SESSION, { code: cleanCode, name: cleanName });
  }

  // shortcut: a leave while not ready only acts locally. After a host's, the players get the EXPIRED final
  // scores once the server's grace period ends; after a player's, the offline seat keeps the nickname until
  // the host removes it or the session ends. Upgrade to a leave flag in the handshake auth, handled by the server, if players hit this.
  async function leaveSession() {
    await sendAction(ClientEvents.LEAVE_SESSION, {}); // best effort: we leave locally either way
    if (room.role === Roles.HOST) {
      endSession(SessionEndReasons.HOST_ENDED); // final scores; the server tells the players
    } else {
      forgetSeat();
      dispatch({ type: "left" });
      socketRef.current?.disconnect();
    }
    return OK;
  }

  // The seat is not resumed yet, so this is local only, like a leave while not ready (see leaveSession).
  function cancelRejoin() {
    forgetSeat();
    dispatch({ type: "left" });
    socketRef.current?.disconnect();
  }

  const value = {
    restoring,
    rejoining: room.rejoining,
    nickname,
    serverUrl: SERVER_URL,
    connected: room.connected,
    ready: room.ready,
    role: room.role,
    playerId: room.playerId,
    session: room.session,
    gameOver: room.gameOver,
    notice: room.notice,
    createSession,
    joinSession,
    leaveSession,
    cancelRejoin,
    openRound: () => sendAction(ClientEvents.OPEN_ROUND, {}),
    closeRound: () => sendAction(ClientEvents.CLOSE_ROUND, {}),
    judge: (correct) =>
      sendAction(ClientEvents.JUDGE_ROUND, { playerId: room.session?.round.buzzedPlayerId, correct }),
    adjustScore: (playerId, delta) => sendAction(ClientEvents.ADJUST_SCORE, { playerId, delta }),
    removePlayer: (playerId) => sendAction(ClientEvents.REMOVE_PLAYER, { playerId }),
    restartSession: () => sendAction(ClientEvents.RESTART_SESSION, {}),
    buzz: () => sendAction(ClientEvents.BUZZ, {}),
    dismissGameOver: () => dispatch({ type: "gameOverDismissed" }),
    clearNotice: () => dispatch({ type: "noticeCleared" }),
  };

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession() {
  const value = useContext(SessionContext);
  if (!value) throw new Error("useSession must be used inside SessionProvider");
  return value;
}
