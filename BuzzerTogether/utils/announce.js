import { useEffect } from "react";
import { AccessibilityInfo, Platform } from "react-native";

// accessibilityLiveRegion works on Android only, so iOS screen readers need an explicit
// announcement. Android keeps its live regions: announcing there too would speak twice.
export function useAnnounce(message) {
  useEffect(() => {
    if (Platform.OS === "ios" && message) AccessibilityInfo.announceForAccessibility(message);
  }, [message]);
}
