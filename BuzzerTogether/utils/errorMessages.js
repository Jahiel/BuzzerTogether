import { ErrorCodes, Limits, SessionEndReasons } from "./protocol";

// Failures detected by the app itself; they never come from the server.
export const ClientErrorCodes = Object.freeze({
  SERVER_UNREACHABLE: "SERVER_UNREACHABLE",
  SERVER_NOT_CONFIGURED: "SERVER_NOT_CONFIGURED",
});

const SOMETHING_WENT_WRONG = "Something went wrong. Try again.";

// Maps, not object literals: codes come from the network and must not hit Object.prototype keys.
const errorMessages = new Map([
  [ErrorCodes.INVALID_PAYLOAD, SOMETHING_WENT_WRONG],
  [ErrorCodes.INVALID_NAME, `Pick a nickname of 1 to ${Limits.NAME_MAX_LENGTH} visible characters.`],
  [ErrorCodes.INVALID_CODE, `Session codes have ${Limits.CODE_LENGTH} letters or digits.`],
  [ErrorCodes.SESSION_NOT_FOUND, "No session with this code. Check it with the host."],
  [ErrorCodes.SESSION_FULL, "This session is full."],
  [ErrorCodes.SERVER_FULL, "The server is busy. Try again in a few minutes."],
  [ErrorCodes.NAME_TAKEN, "Someone in this session already uses that nickname."],
  [ErrorCodes.ALREADY_IN_SESSION, "You are already in a session."],
  [ErrorCodes.NOT_IN_SESSION, "You are no longer in this session."],
  [ErrorCodes.NOT_HOST, "Only the host can do that."],
  [ErrorCodes.NOT_PLAYER, "Only players can buzz."],
  [ErrorCodes.PLAYER_NOT_FOUND, "This player is no longer in the session."],
  [ErrorCodes.INVALID_STATE, "The round has already moved on."],
  [ErrorCodes.ROUND_NOT_OPEN, "The buzzers are closed."],
  [ErrorCodes.LOCKED_OUT, "You already answered this question."],
  [
    ErrorCodes.VERSION_MISMATCH,
    "This app and the game server have different versions. Update the older one.",
  ],
  [ErrorCodes.INTERNAL_ERROR, SOMETHING_WENT_WRONG],
  [
    ClientErrorCodes.SERVER_UNREACHABLE,
    "Can't reach the game server. Is it running, and is this phone on the same Wi-Fi?",
  ],
  [
    ClientErrorCodes.SERVER_NOT_CONFIGURED,
    "No valid game server address. Set EXPO_PUBLIC_SOCKET_SERVER_URL to an http:// or https:// URL with no path.",
  ],
]);

const endReasonMessages = new Map([
  [SessionEndReasons.HOST_ENDED, "The host ended the session."],
  [SessionEndReasons.EXPIRED, "The session ended: the host was away for too long."],
  [SessionEndReasons.REPLACED, "This seat is now used on another screen."],
  [SessionEndReasons.REMOVED, "The host removed you from the game."],
  [SessionEndReasons.NOT_FOUND, "Your last session is no longer available."],
]);

// Accepts any ErrorCodes or ClientErrorCodes value; anything else gets the generic message.
export function messageForError(code) {
  return errorMessages.get(code) ?? SOMETHING_WENT_WRONG;
}

export function messageForEndReason(reason) {
  return endReasonMessages.get(reason) ?? "The session ended.";
}
