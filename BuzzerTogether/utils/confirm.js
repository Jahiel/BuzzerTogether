import { Alert, Platform } from "react-native";

// Resolves true when the user confirms. React Native Web's Alert.alert does nothing,
// so the web preview uses the browser dialog instead.
export function confirm({ title, message, confirmLabel }) {
  if (Platform.OS === "web") {
    return Promise.resolve(window.confirm([title, message].filter(Boolean).join("\n\n")));
  }
  return new Promise((resolve) => {
    Alert.alert(title, message, [
      { text: "Cancel", style: "cancel", onPress: () => resolve(false) },
      { text: confirmLabel, style: "destructive", onPress: () => resolve(true) },
    ]);
  });
}
