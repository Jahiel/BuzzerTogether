import { Pressable, StyleSheet, Text, View } from "react-native";

import CustomButton from "./CustomButton";
import { useAnnounce } from "../utils/announce";
import { rankPlayers } from "../utils/ranking";
import { colors, fonts } from "../utils/theme";

// Without a round (final standings) only the offline tag can apply.
function tagFor(player, round) {
  if (round?.buzzedPlayerId === player.id) return "buzzed";
  if (round?.lockedOutPlayerIds.includes(player.id)) return "sits out";
  return player.connected ? null : "offline";
}

// With onSelect, a tap on a row selects its player and shows the buttons that act on them.
export default function Scoreboard({
  players,
  round,
  meId,
  title = "Scoreboard",
  selectedId,
  onSelect,
  onAdjust,
  onRemove,
  actionsDisabled,
}) {
  const Row = onSelect ? Pressable : View;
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
        const label = [`${player.rank}. ${name}`, points, tag].filter(Boolean).join(", ");
        const selected = player.id === selectedId;
        // The live region reads a corrected score on Android; PlayerActions announces it on iOS.
        const selectable = onSelect && {
          accessibilityRole: "button",
          "aria-expanded": selected,
          accessibilityLiveRegion: selected ? "polite" : "none",
          onPress: () => onSelect(player.id),
        };
        return (
          <View key={player.id} style={styles.entry}>
            <Row
              accessible
              {...selectable}
              accessibilityLabel={label}
              style={[
                styles.row,
                (player.id === meId || selected) && styles.outlined,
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
            </Row>
            {selected ? (
              <PlayerActions
                player={player}
                points={points}
                disabled={actionsDisabled}
                onAdjust={onAdjust}
                onRemove={onRemove}
              />
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

function PlayerActions({ player, points, disabled, onAdjust, onRemove }) {
  useAnnounce(`${player.name}, ${points}`);
  return (
    <View style={styles.actions}>
      <CustomButton
        label="-1 point"
        accessibilityLabel={`Remove 1 point from ${player.name}`}
        variant="outline"
        compact
        disabled={disabled || player.score === 0}
        onPress={() => onAdjust(player.id, -1)}
        style={styles.action}
      />
      <CustomButton
        label="+1 point"
        accessibilityLabel={`Add 1 point to ${player.name}`}
        variant="outline"
        compact
        disabled={disabled}
        onPress={() => onAdjust(player.id, 1)}
        style={styles.action}
      />
      <CustomButton
        label="Remove"
        accessibilityLabel={`Remove ${player.name} from the game`}
        variant="dangerOutline"
        compact
        disabled={disabled}
        onPress={() => onRemove(player)}
        style={styles.action}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  board: { gap: 6 },
  title: { fontFamily: fonts.heading, fontSize: 17, lineHeight: 22, color: colors.ink },
  empty: { fontSize: 15, lineHeight: 22, color: colors.muted },
  entry: { gap: 6 },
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
  outlined: { borderColor: colors.brand },
  buzzedRow: { backgroundColor: colors.winnerSoft },
  // Wraps so Remove drops to a second line on narrow screens and at large text sizes.
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 12, paddingBottom: 6 },
  action: { flexGrow: 1 },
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
