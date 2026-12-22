import { setAudioModeAsync, useAudioPlayer } from "expo-audio";
import { useEffect, useRef } from "react";
import { Vibration } from "react-native";

const PULSE_MS = 150;
// One long pulse on Android. iOS pulses have a fixed length: it plays two, 600 ms apart.
const WON_PATTERN = [0, 600];

// The phone's silent switch is the mute, and music from other apps keeps playing.
const AUDIO_MODE = { playsInSilentMode: false, interruptionMode: "mixWithOthers" };

// Sound is a bonus: a failure never reaches the game.
const ignoreAudioError = () => {};

async function playFromStart(player) {
  // A finished sound stays at its end. Pause first: on Android the seek alone would restart it,
  // even on a silenced phone. A sound never played is at 0, and iOS cannot seek before it has loaded.
  if (player.currentTime > 0) {
    player.pause();
    await player.seekTo(0);
  }
  player.play();
}

// Vibrates when the player's buzzer opens and when they buzz first. mode comes from getBuzzerMode.
export function usePlayerFeedback(mode) {
  // Offline does not count: the same mode after a reconnection is not a change.
  const lastMode = useRef(mode);
  useEffect(() => {
    if (mode === "offline" || mode === lastMode.current) return;
    lastMode.current = mode;
    if (mode === "open") Vibration.vibrate(PULSE_MS);
    if (mode === "won") Vibration.vibrate(WON_PATTERN);
  }, [mode]);
}

// Vibrates and sounds the buzzer on the host's phone when a player buzzes (null: nobody has).
export function useHostFeedback(buzzedPlayerId) {
  const player = useAudioPlayer(require("../assets/buzz.wav"));
  useEffect(() => {
    setAudioModeAsync(AUDIO_MODE).catch(ignoreAudioError);
  }, []);

  const lastBuzzed = useRef(buzzedPlayerId);
  useEffect(() => {
    if (buzzedPlayerId === lastBuzzed.current) return;
    lastBuzzed.current = buzzedPlayerId;
    if (!buzzedPlayerId) return;
    Vibration.vibrate(PULSE_MS);
    playFromStart(player).catch(ignoreAudioError);
  }, [buzzedPlayerId, player]);
}
