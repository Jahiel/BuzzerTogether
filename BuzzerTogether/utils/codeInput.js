import { Limits } from "./protocol";

// Keeps only characters a session code can contain, so typos never reach the server.
export function normalizeCode(text) {
  return [...String(text ?? "").toUpperCase()]
    .filter((char) => Limits.CODE_ALPHABET.includes(char))
    .join("")
    .slice(0, Limits.CODE_LENGTH);
}
