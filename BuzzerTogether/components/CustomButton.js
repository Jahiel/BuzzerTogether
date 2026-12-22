import { ActivityIndicator, Pressable, StyleSheet, Text } from "react-native";

import { colors, fonts } from "../utils/theme";

// Label color per variant; the container style is styles[variant].
const labelColors = {
  primary: colors.ink,
  dark: colors.onDark,
  success: colors.onDark,
  dangerOutline: colors.danger,
  outline: colors.ink,
  text: colors.muted,
};

export default function CustomButton({
  label,
  accessibilityLabel = label,
  onPress,
  variant = "primary",
  compact = false,
  disabled = false,
  loading = false,
  style,
}) {
  const inactive = disabled || loading;
  const color = labelColors[variant];
  const small = compact || variant === "text";
  return (
    <Pressable
      onPress={onPress}
      disabled={inactive}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled: inactive, busy: loading }}
      style={({ pressed }) => [
        styles.base,
        styles[variant],
        compact && styles.compact,
        pressed && styles.pressed,
        disabled && !loading && styles.disabled,
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={color} />
      ) : (
        <Text style={[styles.label, small && styles.smallLabel, { color }]}>{label}</Text>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    minHeight: 56,
    paddingHorizontal: 20,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  compact: { minHeight: 44, paddingHorizontal: 18, borderRadius: 999 },
  pressed: { opacity: 0.85 },
  disabled: { opacity: 0.5 },
  label: { fontFamily: fonts.heading, fontSize: 17, textAlign: "center" },
  smallLabel: { fontSize: 15 },
  primary: { backgroundColor: colors.brand },
  dark: { backgroundColor: colors.ink },
  success: { backgroundColor: colors.success },
  dangerOutline: { backgroundColor: colors.surface, borderWidth: 2, borderColor: colors.danger },
  outline: { backgroundColor: colors.surface, borderWidth: 1.5, borderColor: colors.borderStrong },
  text: { minHeight: 44, paddingHorizontal: 12 },
});
