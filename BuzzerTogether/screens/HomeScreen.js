import { useState } from "react";
import {
  Image,
  Keyboard,
  KeyboardAvoidingView,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import Banner from "../components/Banner";
import CustomButton from "../components/CustomButton";
import InputField from "../components/InputField";
import { useSession } from "../context/SessionContext";
import { useAnnounce } from "../utils/announce";
import { normalizeCode } from "../utils/codeInput";
import { ClientErrorCodes, messageForError } from "../utils/errorMessages";
import { ErrorCodes, Limits } from "../utils/protocol";
import { colors, fonts } from "../utils/theme";

// A failure about one field shows on that field; any other shows under the button pressed.
const errorFields = new Map([
  [ErrorCodes.INVALID_NAME, "name"],
  [ErrorCodes.NAME_TAKEN, "name"],
  [ErrorCodes.INVALID_CODE, "code"],
  [ErrorCodes.SESSION_NOT_FOUND, "code"],
]);

export default function HomeScreen() {
  const { nickname, serverUrl, notice, createSession, joinSession, clearNotice } = useSession();
  const [name, setName] = useState(nickname ?? "");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(null); // "create" | "join" while that request runs
  // { target: "name" | "code" (the fields) or "create" | "join" (the buttons), message }
  const [error, setError] = useState(null);
  const errorFor = (target) => (error?.target === target ? error.message : undefined);
  useAnnounce(error?.message);

  async function submit(target, request) {
    if (busy) return;
    Keyboard.dismiss();
    if (!name.trim()) {
      setError({ target: "name", message: messageForError(ErrorCodes.INVALID_NAME) });
      return;
    }
    setError(null);
    setBusy(target);
    const result = await request();
    // On success the app replaces this screen with the game room.
    setBusy(null);
    if (!result.ok) {
      setError({ target: errorFields.get(result.code) ?? target, message: result.message });
    }
  }
  const create = () => submit("create", () => createSession(name));
  const join = () => submit("join", () => joinSession(code, name));

  return (
    <SafeAreaView style={styles.safe}>
      <KeyboardAvoidingView behavior="padding" style={styles.fill}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <Image
            source={require("../assets/logo.png")}
            resizeMode="contain"
            accessible
            accessibilityRole="image"
            accessibilityLabel="BuzzerTogether"
            style={styles.logo}
          />
          <Text accessibilityRole="header" style={styles.tagline}>
            Turn your phones into game-show buzzers.
          </Text>
          {serverUrl ? null : (
            <Banner
              tone="warning"
              message={messageForError(ClientErrorCodes.SERVER_NOT_CONFIGURED)}
            />
          )}
          {notice ? <Banner message={notice} onDismiss={() => clearNotice()} /> : null}
          <InputField
            label="Your nickname"
            helper={`Shown on the scoreboard. Up to ${Limits.NAME_MAX_LENGTH} characters.`}
            error={errorFor("name")}
            value={name}
            onChangeText={(text) => {
              setName(text);
              setError(null);
            }}
            maxLength={Limits.NAME_MAX_LENGTH}
            placeholder="e.g. Sam"
            autoCapitalize="words"
            autoCorrect={false}
          />
          <View style={styles.card}>
            <Text accessibilityRole="header" style={styles.cardTitle}>
              Host a game
            </Text>
            <Text style={styles.body}>
              Create a session, read your questions out loud and judge who buzzed first.
            </Text>
            <CustomButton
              label="Create a session"
              onPress={create}
              loading={busy === "create"}
              disabled={busy !== null}
            />
            {errorFor("create") ? (
              <Text accessibilityLiveRegion="polite" style={styles.error}>
                {errorFor("create")}
              </Text>
            ) : null}
          </View>
          <View style={styles.divider}>
            <View style={styles.line} />
            <Text style={styles.or}>or</Text>
            <View style={styles.line} />
          </View>
          <View style={styles.card}>
            <Text accessibilityRole="header" style={styles.cardTitle}>
              Join a game
            </Text>
            <InputField
              label="Session code"
              helper={`Ask the host for the ${Limits.CODE_LENGTH}-character code.`}
              error={errorFor("code")}
              value={code}
              // No maxLength: it cuts a pasted " K7QP" before normalizeCode cleans and caps it.
              onChangeText={(text) => {
                setCode(normalizeCode(text));
                setError(null);
              }}
              placeholder="ABCD"
              autoCapitalize="characters"
              autoCorrect={false}
              autoComplete="off"
              spellCheck={false}
              returnKeyType="go"
              onSubmitEditing={join}
              style={styles.codeInput}
            />
            <CustomButton
              label="Join"
              variant="dark"
              onPress={join}
              loading={busy === "join"}
              disabled={busy !== null}
            />
            {errorFor("join") ? (
              <Text accessibilityLiveRegion="polite" style={styles.error}>
                {errorFor("join")}
              </Text>
            ) : null}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  fill: { flex: 1 },
  content: { padding: 20, paddingBottom: 28, gap: 16 },
  logo: { alignSelf: "center", width: 194, height: 120 },
  tagline: {
    textAlign: "center",
    fontFamily: fonts.heading,
    fontSize: 24,
    lineHeight: 30,
    color: colors.ink,
  },
  card: {
    gap: 14,
    padding: 20,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  cardTitle: { fontFamily: fonts.heading, fontSize: 21, lineHeight: 26, color: colors.ink },
  body: { fontSize: 15, lineHeight: 22, color: colors.muted },
  error: { fontSize: 14, lineHeight: 20, color: colors.danger },
  divider: { flexDirection: "row", alignItems: "center", gap: 12 },
  line: { flex: 1, height: 1, backgroundColor: colors.borderStrong },
  or: { fontSize: 14, color: colors.muted },
  codeInput: {
    height: 64,
    textAlign: "center",
    fontFamily: fonts.heading,
    fontSize: 30,
    letterSpacing: 9,
  },
});
