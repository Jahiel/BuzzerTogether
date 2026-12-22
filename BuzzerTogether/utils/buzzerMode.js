import { RoundStatus } from "./protocol";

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
