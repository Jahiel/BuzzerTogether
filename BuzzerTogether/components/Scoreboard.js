import { StyleSheet, Text, View } from "react-native";

import { rankPlayers } from "../utils/ranking";
import { colors, fonts } from "../utils/theme";

// Without a round (final standings) only the offline tag can apply.
function tagFor(player, round) {
  if (round?.buzzedPlayerId === player.id) return "buzzed";
  if (round?.lockedOutPlayerIds.includes(player.id)) return "sits out";
  return player.connected ? null : "offline";
}

export default function Scoreboard({ players, round, meId, title = "Scoreboard" }) {
  return (
    <View style={styles.board}>
      <Text accessibilityRole="header" style={styles.title}>
        {title}
      </Text>
      {players.length === 0 ? <Text style={styles.empty}>No players yet.</Text> : null}
      {rankPlayers(players).map((player) => {
        const tag = tagFor(player, round);
        const name = player.id === meId ? `${player.name} (you)` : player.name;
        const points = `${player.score} ${player.score === 1 ? "point" : "points"}`;
        return (
          <View
            key={player.id}
            accessible
            accessibilityLabel={[`${player.rank}. ${name}`, points, tag].filter(Boolean).join(", ")}
            style={[
              styles.row,
              player.id === meId && styles.me,
              tag === "buzzed" && styles.buzzedRow,
            ]}
          >
            <Text style={styles.rank}>{player.rank}</Text>
            <Text numberOfLines={1} style={[styles.name, !player.connected && styles.offline]}>
              {name}
            </Text>
            {tag ? (
              <Text style={[styles.tag, tag === "buzzed" && styles.buzzedTag]}>{tag}</Text>
            ) : null}
            <Text style={styles.score}>{player.score}</Text>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  board: { gap: 6 },
  title: { fontFamily: fonts.heading, fontSize: 17, lineHeight: 22, color: colors.ink },
  empty: { fontSize: 15, lineHeight: 22, color: colors.muted },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 46,
    paddingHorizontal: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  me: { borderColor: colors.brand },
  buzzedRow: { backgroundColor: colors.winnerSoft },
  rank: { minWidth: 18, fontSize: 15, fontWeight: "700", color: colors.muted },
  name: { flex: 1, fontSize: 16, fontWeight: "500", color: colors.ink },
  offline: { color: colors.muted },
  tag: {
    paddingVertical: 3,
    paddingHorizontal: 9,
    borderRadius: 999,
    overflow: "hidden",
    backgroundColor: colors.idle,
    fontSize: 12,
    fontWeight: "700",
    color: colors.ink,
  },
  buzzedTag: { backgroundColor: colors.winner },
  score: {
    minWidth: 24,
    textAlign: "right",
    fontFamily: fonts.heading,
    fontSize: 18,
    color: colors.ink,
  },
});
