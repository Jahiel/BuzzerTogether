import { RoundStatus } from "./protocol";

const EARLY_TAP_PENALTY_MS = 750;

// What a player's buzzer shows: 'offline' | 'waiting' | 'open' | 'lockedOut' | 'won' | 'lost'.
export function getBuzzerMode({ ready, session, playerId }) {
  if (!ready || !session) return "offline";
  const { status, buzzedPlayerId, lockedOutPlayerIds } = session.round;
  if (status === RoundStatus.CLOSED) return "waiting";
  if (status === RoundStatus.BUZZED && buzzedPlayerId === playerId) return "won";
  // A wrong answer sits the player out for the rest of the question, whoever buzzes next.
  if (lockedOutPlayerIds.includes(playerId)) return "lockedOut";
  return status === RoundStatus.OPEN ? "open" : "lost";
}

// Without a penalty, hammering the button until it opens beats listening to the question.
// Returns how many ms the buzzer still ignores presses, counted from the last touch made while waiting.
// shortcut: enforced by the app only, a modified app escapes it. Move it to the server if cheating matters.
export function getPenaltyLeft(earlyTouchAt, now) {
  return Math.max(0, earlyTouchAt + EARLY_TAP_PENALTY_MS - now);
}
