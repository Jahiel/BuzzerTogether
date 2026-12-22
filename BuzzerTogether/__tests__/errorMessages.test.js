import { ClientErrorCodes, messageForEndReason, messageForError } from "../utils/errorMessages";
import { ErrorCodes, SessionEndReasons } from "../utils/protocol";

const GENERIC = "Something went wrong. Try again.";
// Codes that only a bug can produce: the generic message is the right one.
const GENERIC_CODES = [ErrorCodes.INVALID_PAYLOAD, ErrorCodes.INTERNAL_ERROR];

describe("messageForError", () => {
  const specificCodes = [...Object.values(ErrorCodes), ...Object.values(ClientErrorCodes)].filter(
    (code) => !GENERIC_CODES.includes(code),
  );

  test.each(specificCodes)("%s has its own message", (code) => {
    expect(messageForError(code)).toEqual(expect.any(String));
    expect(messageForError(code)).not.toBe(GENERIC);
  });

  test.each(GENERIC_CODES)("%s gets the generic message", (code) => {
    expect(messageForError(code)).toBe(GENERIC);
  });

  test("uses the agreed copy", () => {
    expect(messageForError(ErrorCodes.INVALID_NAME)).toBe(
      "Pick a nickname of 1 to 20 visible characters.",
    );
    expect(messageForError(ErrorCodes.INVALID_CODE)).toBe("Session codes have 4 letters or digits.");
    expect(messageForError(ErrorCodes.SESSION_NOT_FOUND)).toBe(
      "No session with this code. Check it with the host.",
    );
    expect(messageForError(ErrorCodes.VERSION_MISMATCH)).toBe(
      "This app and the game server have different versions. Update the older one.",
    );
    expect(messageForError(ClientErrorCodes.SERVER_NOT_CONFIGURED)).toBe(
      "No valid game server address. Set EXPO_PUBLIC_SOCKET_SERVER_URL to an http:// or https:// URL with no path.",
    );
  });

  test("falls back to the generic message for anything unknown", () => {
    expect(messageForError("NOT_A_CODE")).toBe(GENERIC);
    expect(messageForError("constructor")).toBe(GENERIC);
    expect(messageForError(undefined)).toBe(GENERIC);
  });
});

describe("messageForEndReason", () => {
  test.each(Object.values(SessionEndReasons))("%s has its own message", (reason) => {
    expect(messageForEndReason(reason)).not.toBe(messageForEndReason("NOT_A_REASON"));
  });

  test("uses the agreed copy", () => {
    expect(messageForEndReason(SessionEndReasons.HOST_ENDED)).toBe("The host ended the session.");
    expect(messageForEndReason(SessionEndReasons.REPLACED)).toBe(
      "This seat is now used on another screen.",
    );
  });
});
