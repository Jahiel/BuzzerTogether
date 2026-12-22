// Contract between the BuzzerTogether app and server.
// BuzzerTogether/utils/protocol.js and server/src/protocol.js must stay identical: a server test compares them.

// The app sends it as `version` in the handshake auth; the server refuses any other with VERSION_MISMATCH.
// Bump it for every change that breaks an app or a server of the previous version.
export const PROTOCOL_VERSION = 1;

// Client -> server. Every event is sent as (payload, ack); payload is an object, {} when empty.
export const ClientEvents = Object.freeze({
  CREATE_SESSION: "session:create", // { name } -> JoinAck, the caller becomes the host
  JOIN_SESSION: "session:join", // { code, name } -> JoinAck, the caller becomes a player
  LEAVE_SESSION: "session:leave", // {} -> Ack; the host leaving ends the session for everyone
  OPEN_ROUND: "round:open", // {} host only -> Ack
  CLOSE_ROUND: "round:close", // {} host only -> Ack
  JUDGE_ROUND: "round:judge", // { playerId, correct } host only -> Ack
  ADJUST_SCORE: "score:adjust", // { playerId, delta } host only, in any round state; delta is 1 or -1 -> Ack
  REMOVE_PLAYER: "player:remove", // { playerId } host only, in any round state -> Ack; the player gets session:ended
  RESTART_SESSION: "session:restart", // {} host only, in any round state: every score to 0, round closed -> Ack
  BUZZ: "round:buzz", // {} player only -> Ack
});

// Server -> client.
export const ServerEvents = Object.freeze({
  SESSION_STATE: "session:state", // SessionView after every change; after create/join/resume the caller gets it in its ack or session:resumed instead
  SESSION_RESUMED: "session:resumed", // JoinAck data, after a resume through the handshake auth { code, token }
  SESSION_ENDED: "session:ended", // { reason }
});

export const Roles = Object.freeze({ HOST: "host", PLAYER: "player" });

export const RoundStatus = Object.freeze({ CLOSED: "closed", OPEN: "open", BUZZED: "buzzed" });

export const SessionEndReasons = Object.freeze({
  HOST_ENDED: "HOST_ENDED", // the host left
  EXPIRED: "EXPIRED", // the host stayed offline longer than the server's grace period
  REPLACED: "REPLACED", // the same seat was resumed by another connection
  REMOVED: "REMOVED", // the host removed this player
  NOT_FOUND: "NOT_FOUND", // a handshake resume named a session or seat that no longer exists
});

export const ErrorCodes = Object.freeze({
  INVALID_PAYLOAD: "INVALID_PAYLOAD",
  INVALID_NAME: "INVALID_NAME",
  INVALID_CODE: "INVALID_CODE",
  SESSION_NOT_FOUND: "SESSION_NOT_FOUND",
  SESSION_FULL: "SESSION_FULL",
  SERVER_FULL: "SERVER_FULL",
  NAME_TAKEN: "NAME_TAKEN",
  ALREADY_IN_SESSION: "ALREADY_IN_SESSION",
  NOT_IN_SESSION: "NOT_IN_SESSION",
  NOT_HOST: "NOT_HOST",
  NOT_PLAYER: "NOT_PLAYER",
  PLAYER_NOT_FOUND: "PLAYER_NOT_FOUND",
  INVALID_STATE: "INVALID_STATE",
  ROUND_NOT_OPEN: "ROUND_NOT_OPEN",
  LOCKED_OUT: "LOCKED_OUT",
  VERSION_MISMATCH: "VERSION_MISMATCH", // the message of the connect_error, never in an ack
  INTERNAL_ERROR: "INTERNAL_ERROR",
});

export const Limits = Object.freeze({
  NAME_MAX_LENGTH: 20,
  CODE_LENGTH: 4,
  CODE_ALPHABET: "ABCDEFGHJKLMNPQRSTUVWXYZ23456789", // no I, O, 0 or 1: easy to read out loud
});

export const DEFAULT_SERVER_PORT = 3000;
