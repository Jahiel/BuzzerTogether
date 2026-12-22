const byScoreThenName = (a, b) => b.score - a.score || a.name.localeCompare(b.name);

// Competition ranking: tied players share a rank and the next rank is skipped (1, 2, 2, 4).
export function rankPlayers(players) {
  const sorted = [...players].sort(byScoreThenName);
  return sorted.map((player) => ({
    ...player,
    rank: 1 + sorted.findIndex((other) => other.score === player.score),
  }));
}

export function describeWinner(players) {
  if (players.length === 0) return "No players joined.";
  const topScore = Math.max(...players.map((player) => player.score));
  if (topScore <= 0) return "Nobody scored.";
  const names = rankPlayers(players)
    .filter((player) => player.score === topScore)
    .map((player) => player.name);
  if (names.length === 1) return `${names[0]} wins!`;
  return `It's a tie: ${names.slice(0, -1).join(", ")} and ${names.at(-1)}!`;
}
