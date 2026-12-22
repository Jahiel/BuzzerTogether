import { useFonts } from "expo-font";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect } from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";

import CustomButton from "./components/CustomButton";
import { SessionProvider, useSession } from "./context/SessionContext";
import GameRoomScreen from "./screens/GameRoomScreen";
import HomeScreen from "./screens/HomeScreen";
import { colors, fonts } from "./utils/theme";

SplashScreen.preventAutoHideAsync();

function CurrentScreen() {
  const { restoring, rejoining, cancelRejoin, session, gameOver } = useSession();
  if (restoring) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator size="large" color={colors.brandText} accessibilityLabel="Loading" />
      </View>
    );
  }
  // A stored seat is being resumed: the way out matters when the server never answers.
  if (rejoining) {
    return (
      <SafeAreaView style={[styles.loading, styles.rejoining]}>
        <ActivityIndicator size="large" color={colors.brandText} accessibilityLabel="Loading" />
        <Text
          accessibilityRole="header"
          accessibilityLabel={`Rejoining session ${[...rejoining].join(" ")}`}
          style={styles.title}
        >
          Rejoining session {rejoining}...
        </Text>
        <Text style={styles.body}>Waiting for the game server.</Text>
        <CustomButton
          label="Leave game"
          variant="outline"
          onPress={cancelRejoin}
          style={styles.leave}
        />
      </SafeAreaView>
    );
  }
  return session || gameOver ? <GameRoomScreen /> : <HomeScreen />;
}

export default function App() {
  const [fontsLoaded, fontError] = useFonts({
    [fonts.heading]: require("./assets/fonts/Inter-Bold.ttf"),
  });

  // A font that fails to load falls back to the system font instead of keeping the splash up.
  useEffect(() => {
    if (fontsLoaded || fontError) SplashScreen.hideAsync();
  }, [fontsLoaded, fontError]);

  if (!fontsLoaded && !fontError) return null;

  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <SessionProvider>
        <CurrentScreen />
      </SessionProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  loading: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.background,
  },
  rejoining: { padding: 24, gap: 16 },
  title: {
    textAlign: "center",
    fontFamily: fonts.heading,
    fontSize: 24,
    lineHeight: 30,
    color: colors.ink,
  },
  body: { textAlign: "center", fontSize: 15, lineHeight: 22, color: colors.muted },
  leave: { marginTop: 8 },
});
