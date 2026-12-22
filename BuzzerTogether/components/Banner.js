import Ionicons from "@expo/vector-icons/Ionicons";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { colors } from "../utils/theme";

export default function Banner({ message, tone = "info", onDismiss }) {
  return (
    <View
      accessibilityLiveRegion="polite"
      style={[styles.banner, tone === "warning" ? styles.warning : styles.info]}
    >
      <Text style={styles.message}>{message}</Text>
      {onDismiss ? (
        <Pressable
          onPress={onDismiss}
          accessibilityRole="button"
          accessibilityLabel="Dismiss"
          style={({ pressed }) => [styles.dismiss, pressed && styles.pressed]}
        >
          <Ionicons name="close" size={20} color={colors.ink} />
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 14,
    borderWidth: 1,
  },
  info: { backgroundColor: colors.brandSoft, borderColor: colors.brand },
  warning: { backgroundColor: colors.winnerSoft, borderColor: colors.winner },
  message: { flex: 1, fontSize: 15, lineHeight: 22, color: colors.ink },
  // 44 px touch target that takes only 20 px of layout.
  dismiss: { width: 44, height: 44, margin: -12, alignItems: "center", justifyContent: "center" },
  pressed: { opacity: 0.6 },
});
