import { StyleSheet, Text, TextInput, View } from "react-native";

import { colors } from "../utils/theme";

// Controlled field: every prop other than label, helper and error goes to the TextInput.
export default function InputField({ label, helper, error, style, ...inputProps }) {
  const note = error || helper;
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        accessibilityHint={note}
        placeholderTextColor={colors.muted}
        style={[styles.input, error ? styles.inputError : null, style]}
        {...inputProps}
      />
      {note ? (
        <Text accessibilityLiveRegion="polite" style={[styles.note, error ? styles.error : null]}>
          {note}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  field: { gap: 8 },
  label: { fontSize: 15, fontWeight: "500", color: colors.ink },
  input: {
    minHeight: 54,
    paddingHorizontal: 16,
    borderWidth: 1.5,
    borderColor: colors.borderStrong,
    borderRadius: 14,
    backgroundColor: colors.surface,
    fontSize: 17,
    color: colors.ink,
  },
  inputError: { borderColor: colors.danger },
  note: { fontSize: 14, lineHeight: 20, color: colors.muted },
  error: { color: colors.danger },
});
