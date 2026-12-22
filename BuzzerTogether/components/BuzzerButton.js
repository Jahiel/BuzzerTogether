import { useEffect, useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";

import { useAnnounce } from "../utils/announce";
import { getPenaltyLeft } from "../utils/buzzerMode";
import { colors, fonts } from "../utils/theme";

const SIZE = 232;
// A darker rim circle sits RIM px below the raised face: 'open' shows all of it, the other
// modes rest lower and show RESTING px, and a press pushes the face flush onto it.
const RIM = 12;
const RESTING = 8;

// One look per mode returned by getBuzzerMode, plus tooEarly: open, but still penalized.
const looks = {
  open: {
    label: "BUZZ!",
    labelSize: 46,
    face: colors.buzzer,
    rim: colors.buzzerRim,
    caption: "Tap to answer first!",
  },
  waiting: {
    label: "WAIT",
    labelSize: 34,
    face: colors.idle,
    rim: colors.idleRim,
    caption: "Waiting for the host to open the buzzers",
  },
  tooEarly: {
    label: "WAIT",
    labelSize: 34,
    face: colors.idle,
    rim: colors.idleRim,
    caption: "Too early!",
  },
  lockedOut: {
    label: "OUT",
    labelSize: 40,
    face: colors.idle,
    rim: colors.idleRim,
    caption: "Wrong answer: you sit out the rest of this question",
  },
  won: {
    label: "YOU!",
    labelSize: 46,
    face: colors.winner,
    rim: colors.winnerRim,
    caption: "You buzzed first. Answer now!",
  },
  lost: { label: "TOO LATE", labelSize: 30, face: colors.late, rim: colors.lateRim },
  offline: {
    label: "...",
    labelSize: 46,
    face: colors.idle,
    rim: colors.idleRim,
    caption: "Reconnecting...",
  },
};

const ignoreActivation = () => {};

export default function BuzzerButton({ mode: roundMode, buzzedName, onPress }) {
  // When the last touch made while waiting happened, null once its penalty is over.
  const [earlyTouchAt, setEarlyTouchAt] = useState(null);
  useEffect(() => {
    if (earlyTouchAt === null) return undefined;
    const timer = setTimeout(() => setEarlyTouchAt(null), getPenaltyLeft(earlyTouchAt, Date.now()));
    return () => clearTimeout(timer);
  }, [earlyTouchAt]);

  const penalized = earlyTouchAt !== null;
  const mode = roundMode === "open" && penalized ? "tooEarly" : roundMode;
  const look = looks[mode] ?? looks.offline;
  const enabled = mode === "open";
  let caption = look.caption;
  if (mode === "lost") caption = `${buzzedName || "Someone"} buzzed first`;
  if (mode === "waiting" && penalized) caption = "Too early! Wait for the buzzers.";
  const faceTop = enabled ? 0 : RIM - RESTING;
  useAnnounce(enabled ? `Buzzers open. ${caption}` : caption);

  // The first buzz to reach the server wins, so it leaves at touch-down. Screen readers
  // activate through onPress only, which a touch also calls on release: that call must not buzz again.
  // Tied to the press, not to the mode: a burst of states after a stall can hide a mode change.
  const touched = useRef(false);
  function handlePressIn() {
    touched.current = true;
    if (enabled) onPress();
  }
  function handlePress() {
    if (enabled && !touched.current) onPress();
    touched.current = false;
  }

  // Sees every touch without claiming it. The Pressable stays disabled, so it is announced as such
  // and drops the activations that screen readers send without a touch.
  function watchTouchStart() {
    if (mode === "waiting") setEarlyTouchAt(Date.now());
    // On the web, a touch held until the buzzer opens can still end in onPress: it must not buzz.
    if (Platform.OS === "web" && !enabled) touched.current = true;
    return false;
  }
  // Lifted before the opening: no onPress follows, and the next screen reader activation must count.
  function watchTouchEnd() {
    if (!enabled) touched.current = false;
  }

  return (
    <View style={styles.wrap}>
      <View
        onStartShouldSetResponderCapture={watchTouchStart}
        onPointerUp={watchTouchEnd}
        onPointerCancel={watchTouchEnd}
        style={styles.buzzer}
      >
        <View style={[styles.circle, styles.rim, { backgroundColor: look.rim }]} />
        <Pressable
          onPressIn={handlePressIn}
          onPress={handlePress}
          disabled={!enabled}
          // VoiceOver activates with a simulated touch unless the view handles the activation itself.
          onAccessibilityTap={enabled ? undefined : ignoreActivation}
          accessibilityRole="button"
          accessibilityLabel={enabled ? "Buzz" : `Buzzer, ${caption}`}
          accessibilityState={{ disabled: !enabled }}
          style={({ pressed }) => [
            styles.circle,
            styles.face,
            { backgroundColor: look.face, top: pressed ? RIM : faceTop },
          ]}
        >
          <Text
            maxFontSizeMultiplier={1.2}
            style={[
              styles.label,
              { color: enabled ? colors.onDark : colors.ink, fontSize: look.labelSize },
            ]}
          >
            {look.label}
          </Text>
        </Pressable>
      </View>
      <Text accessibilityLiveRegion="polite" style={styles.caption}>
        {caption}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { alignItems: "center", gap: 24 },
  buzzer: { width: SIZE, height: SIZE + RIM },
  circle: { position: "absolute", left: 0, width: SIZE, height: SIZE, borderRadius: SIZE / 2 },
  rim: { top: RIM },
  face: { alignItems: "center", justifyContent: "center" },
  // Browsers drop mouse events on a disabled button and what is in it: let them through to the rim.
  label: { fontFamily: fonts.heading, letterSpacing: 1.5, pointerEvents: "none" },
  caption: {
    maxWidth: 270,
    textAlign: "center",
    fontSize: 17,
    lineHeight: 24,
    fontWeight: "500",
    color: colors.ink,
  },
});
