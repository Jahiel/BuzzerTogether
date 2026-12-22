import { useKeepAwake } from "expo-keep-awake";
import { useEffect, useRef, useState } from "react";
import {
  AccessibilityInfo,
  BackHandler,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import Banner from "../components/Banner";
import BuzzerButton from "../components/BuzzerButton";
import CustomButton from "../components/CustomButton";
import Scoreboard from "../components/Scoreboard";
import { useSession } from "../context/SessionContext";
import { useAnnounce } from "../utils/announce";
import { getBuzzerMode } from "../utils/buzzerMode";
import { confirm } from "../utils/confirm";
import { messageForEndReason } from "../utils/errorMessages";
import { useHostFeedback, usePlayerFeedback } from "../utils/feedback";
import { Roles, RoundStatus, SessionEndReasons } from "../utils/protocol";
import { describeWinner, rankPlayers } from "../utils/ranking";
import { colors, fonts } from "../utils/theme";

const END_CONFIRM = {
  title: "End session",
  message: "End the session for everyone?",
  confirmLabel: "End session",
};
const LEAVE_CONFIRM = {
  title: "Leave",
  message: "Leave the game? Your score will be lost.",
  confirmLabel: "Leave",
};
const RESTART_CONFIRM = {
  title: "New game",
  message: "Start a new game with the same players? Every score goes back to 0.",
  confirmLabel: "New game",
};
const removeConfirm = (name) => ({
  title: "Remove player",
  message: `Remove ${name} from the game? Their score will be lost.`,
  confirmLabel: "Remove",
});
const ROOM_PADDING_TOP = 16;
const ROOM_PADDING_BOTTOM = 28;
const ROOM_GAP = 16;
// Room for the scoreboard title and its first row. With less, the whole screen scrolls instead.
const MIN_BOARD_HEIGHT = 100;
// A new state can draw another button where the last one was: a double tap must not hit it.
const CHANGE_GUARD_MS = 400;

// Wraps an action so it is ignored right after the key changed.
function useChangeGuard(key) {
  const changedAt = useRef(0);
  useEffect(() => {
    changedAt.current = Date.now();
  }, [key]);
  return (action) => (...args) => {
    if (Date.now() - changedAt.current >= CHANGE_GUARD_MS) action(...args);
  };
}

// Between questions, once there is a score to reset.
const canRestart = ({ round, players }) =>
  round.status === RoundStatus.CLOSED && players.some((player) => player.score > 0);

export default function GameRoomScreen() {
  const {
    role,
    playerId,
    session,
    ready,
    gameOver,
    leaveSession,
    adjustScore,
    removePlayer,
    dismissGameOver,
  } = useSession();
  const [leaving, setLeaving] = useState(false);
  const isHost = role === Roles.HOST;
  // Kept here because RoomLayout remounts the scoreboard when it changes the way it scrolls.
  const [selectedId, setSelectedId] = useState(null);
  // A corrected score can move the rows: repeated taps on "+1 point" must not select another player.
  const shownOrder = rankPlayers(session?.players ?? []).map((player) => player.id);
  // The "New game" button moves the whole scoreboard when it comes and goes.
  const restartShown = session !== null && canRestart(session);
  const guardOrder = useChangeGuard(`${shownOrder.join()} ${restartShown}`);
  // Closing another player's buttons moves the tapped row up: a double tap must not hit its own buttons.
  const guardSelection = useChangeGuard(`${selectedId} ${restartShown}`);
  const playerActions = isHost && {
    selectedId,
    onSelect: guardOrder((id) => setSelectedId(id === selectedId ? null : id)),
    onAdjust: guardSelection(adjustScore),
    onRemove: guardSelection(requestRemove),
    actionsDisabled: !ready,
  };

  async function requestRemove({ id, name }) {
    if (!(await confirm(removeConfirm(name)))) return;
    const { ok } = await removePlayer(id);
    if (ok) AccessibilityInfo.announceForAccessibility(`${name} was removed.`);
  }

  async function requestLeave() {
    if (leaving || !(await confirm(isHost ? END_CONFIRM : LEAVE_CONFIRM))) return;
    setLeaving(true);
    await leaveSession();
    setLeaving(false);
  }

  // No navigation stack: without this, Android back would send the app to the background mid-game.
  // No dependency list, so the listener always sees the current state.
  useEffect(() => {
    if (Platform.OS !== "android") return undefined; // the web shim logs an error on every call
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      if (gameOver) dismissGameOver();
      else requestLeave();
      return true;
    });
    return () => subscription.remove();
  });

  // Both platforms: the live regions that could speak the end unmount with the room.
  useEffect(() => {
    if (!gameOver) return;
    const players = gameOver.session?.players ?? [];
    AccessibilityInfo.announceForAccessibility(`Game over. ${describeWinner(players)}`);
  }, [gameOver]);

  if (gameOver) {
    const players = gameOver.session?.players ?? [];
    // Only the host has no player id.
    const reason =
      gameOver.reason === SessionEndReasons.HOST_ENDED && gameOver.playerId === null
        ? "You ended the session."
        : messageForEndReason(gameOver.reason);
    return (
      <SafeAreaView style={styles.safe}>
        <ScrollView contentContainerStyle={styles.content}>
          <Text accessibilityRole="header" style={styles.title}>
            Game over
          </Text>
          <Text style={styles.body}>{reason}</Text>
          <Text style={styles.winner}>{describeWinner(players)}</Text>
          <Scoreboard title="Final scores" players={players} meId={gameOver.playerId} />
        </ScrollView>
        <View style={styles.footer}>
          <CustomButton label="Back to home" onPress={() => dismissGameOver()} />
        </View>
      </SafeAreaView>
    );
  }
  if (!session) return null;

  const view = isHost ? (
    <HostView session={session} leaving={leaving} onEnd={requestLeave} />
  ) : (
    <PlayerView session={session} leaving={leaving} onLeave={requestLeave} />
  );
  const scoreboard = (
    <Scoreboard players={session.players} round={session.round} meId={playerId} {...playerActions} />
  );
  return (
    <SafeAreaView style={styles.safe}>
      <KeepAwake />
      <RoomLayout scoreboard={scoreboard}>{view}</RoomLayout>
    </SafeAreaView>
  );
}

// The buzzer and the host controls stay in view and only the scoreboard scrolls. When they leave it
// too little room (small screen, banners, large text), the whole screen scrolls so nothing is cut off.
// Measured, because banners, wrapped lines and the text size all change the height of the fixed part.
function RoomLayout({ children, scoreboard }) {
  const screenRef = useRef(null);
  const [screenHeight, setScreenHeight] = useState(0);
  const [fixedHeight, setFixedHeight] = useState(0);
  const boardHeight = Math.floor(
    screenHeight - fixedHeight - ROOM_PADDING_TOP - ROOM_GAP - ROOM_PADDING_BOTTOM,
  );
  const boardScrolls = boardHeight >= MIN_BOARD_HEIGHT;

  // Without this, a screen scrolled down when a banner leaves could stay stuck there.
  useEffect(() => {
    if (boardScrolls) screenRef.current?.scrollTo({ y: 0, animated: false });
  }, [boardScrolls]);

  return (
    <ScrollView
      ref={screenRef}
      scrollEnabled={!boardScrolls}
      onLayout={(event) => setScreenHeight(event.nativeEvent.layout.height)}
      contentContainerStyle={styles.content}
    >
      <View
        onLayout={(event) => setFixedHeight(event.nativeEvent.layout.height)}
        style={styles.fixed}
      >
        {children}
      </View>
      {boardScrolls ? (
        <ScrollView style={{ height: boardHeight }}>{scoreboard}</ScrollView>
      ) : (
        scoreboard
      )}
    </ScrollView>
  );
}

// Rendered by the live room only, so the phone can sleep on Game over.
function KeepAwake() {
  // The option catches the rejection a web preview without a wake lock raises on unmount.
  useKeepAwake(undefined, { suppressDeactivateWarnings: true });
  return null;
}

function HostView({ session, leaving, onEnd }) {
  const { ready } = useSession();
  useHostFeedback(session.round.buzzedPlayerId);
  const count = session.players.length;
  const offline = session.players.filter((player) => !player.connected).length;
  const countText =
    `${count} ${count === 1 ? "player" : "players"}` + (offline > 0 ? `, ${offline} offline` : "");
  return (
    <>
      <View style={styles.header}>
        <Text accessibilityRole="header" style={styles.headerTitle}>
          You are hosting
        </Text>
        <CustomButton
          label="End session"
          variant="dangerOutline"
          compact
          loading={leaving}
          onPress={onEnd}
        />
      </View>
      {ready ? null : (
        <Banner
          tone="warning"
          message="Reconnecting... The buzzer controls come back with the connection."
        />
      )}
      <View
        accessible
        accessibilityLabel={`Session code ${[...session.code].join(" ")}. Players join with this code, ${countText}.`}
        style={styles.codeCard}
      >
        <Text style={styles.codeLabel}>Session code</Text>
        <Text maxFontSizeMultiplier={1.2} style={styles.code}>
          {session.code}
        </Text>
        <Text style={styles.codeHint}>Players join with this code - {countText}</Text>
      </View>
      <RoundCard session={session} />
    </>
  );
}

function RoundCard({ session }) {
  const { ready, openRound, closeRound, judge, restartSession } = useSession();
  const { round, players } = session;
  const buzzedName = players.find((player) => player.id === round.buzzedPlayerId)?.name;
  const title =
    round.status === RoundStatus.CLOSED
      ? "Ready for the next question?"
      : round.status === RoundStatus.OPEN
        ? "Buzzers are open"
        : `${buzzedName ?? "Someone"} buzzed first!`;
  useAnnounce(title);

  const guard = useChangeGuard(`${round.status} ${round.buzzedPlayerId}`);

  async function requestRestart() {
    if (!(await confirm(RESTART_CONFIRM))) return;
    const { ok } = await restartSession();
    if (ok) AccessibilityInfo.announceForAccessibility("New game. Every score is back to 0.");
  }

  if (round.status === RoundStatus.CLOSED) {
    return (
      <View accessibilityLiveRegion="polite" style={styles.card}>
        <Text accessibilityRole="header" style={styles.cardTitle}>
          {title}
        </Text>
        <Text style={styles.body}>Read it out loud, then open the buzzers.</Text>
        <CustomButton label="Open buzzers" disabled={!ready} onPress={guard(() => openRound())} />
        {canRestart(session) ? (
          <CustomButton
            label="New game"
            variant="text"
            disabled={!ready}
            onPress={guard(requestRestart)}
          />
        ) : null}
      </View>
    );
  }

  if (round.status === RoundStatus.OPEN) {
    const connected = players.filter((player) => player.connected);
    const nobodyLeft =
      connected.length > 0 &&
      connected.every((player) => round.lockedOutPlayerIds.includes(player.id));
    const out = round.lockedOutPlayerIds.length;
    const sitOut = out === 0 ? "" : ` ${out} ${out === 1 ? "player sits" : "players sit"} out.`;
    return (
      <View accessibilityLiveRegion="polite" style={styles.card}>
        <View style={styles.row}>
          <View style={styles.liveDot} />
          <Text accessibilityRole="header" style={[styles.cardTitle, styles.shrink]}>
            {title}
          </Text>
        </View>
        <Text style={styles.body}>
          {nobodyLeft
            ? "Nobody left to answer. Close the buzzers to move on."
            : `Waiting for the first buzz.${sitOut}`}
        </Text>
        <CustomButton
          label="Close buzzers"
          variant="outline"
          disabled={!ready}
          onPress={guard(() => closeRound())}
        />
      </View>
    );
  }

  return (
    <View accessibilityLiveRegion="polite" style={styles.card}>
      <Text accessibilityRole="header" style={styles.buzzedTitle}>
        {title}
      </Text>
      <Text style={styles.body}>Is the answer right?</Text>
      <View style={styles.row}>
        <CustomButton
          label="Correct +1"
          variant="success"
          disabled={!ready}
          onPress={guard(() => judge(true))}
          style={styles.fill}
        />
        <CustomButton
          label="Wrong"
          variant="dangerOutline"
          disabled={!ready}
          onPress={guard(() => judge(false))}
          style={styles.fill}
        />
      </View>
      <CustomButton
        label="Close buzzers"
        variant="text"
        disabled={!ready}
        onPress={guard(() => closeRound())}
      />
    </View>
  );
}

function PlayerView({ session, leaving, onLeave }) {
  const { ready, playerId, buzz } = useSession();
  const { players, round } = session;
  const score = players.find((player) => player.id === playerId)?.score ?? 0;
  const buzzedName = players.find((player) => player.id === round.buzzedPlayerId)?.name;
  const mode = getBuzzerMode({ ready, session, playerId });
  usePlayerFeedback(mode);
  return (
    <>
      <View style={styles.header}>
        <View style={styles.fill}>
          <Text style={styles.small}>Session {session.code}</Text>
          <Text accessibilityRole="header" numberOfLines={1} style={styles.headerTitle}>
            Hosted by {session.hostName}
          </Text>
        </View>
        <CustomButton
          label="Leave"
          variant="outline"
          compact
          loading={leaving}
          onPress={onLeave}
        />
      </View>
      {ready ? null : (
        <Banner tone="warning" message="Reconnecting... Your seat and score are kept." />
      )}
      {session.hostConnected ? null : (
        <Banner tone="warning" message="The host is offline. Waiting for them to come back..." />
      )}
      <View accessible accessibilityLabel={`Your score: ${score}`} style={styles.scoreLine}>
        <Text style={styles.body}>Your score</Text>
        <Text style={styles.myScore}>{score}</Text>
      </View>
      <BuzzerButton mode={mode} buzzedName={buzzedName} onPress={() => buzz()} />
    </>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  fill: { flex: 1 },
  shrink: { flexShrink: 1 },
  content: {
    paddingHorizontal: 20,
    paddingTop: ROOM_PADDING_TOP,
    paddingBottom: ROOM_PADDING_BOTTOM,
    gap: ROOM_GAP,
  },
  fixed: { gap: ROOM_GAP },
  footer: {
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  // Wraps so the End session or Leave button drops to a second line at large text sizes.
  header: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    minHeight: 44,
  },
  headerTitle: { fontFamily: fonts.heading, fontSize: 17, lineHeight: 22, color: colors.ink },
  small: { fontSize: 13, lineHeight: 18, color: colors.muted },
  title: { fontFamily: fonts.heading, fontSize: 30, lineHeight: 36, color: colors.ink },
  winner: { fontFamily: fonts.heading, fontSize: 22, lineHeight: 28, color: colors.ink },
  body: { fontSize: 15, lineHeight: 22, color: colors.muted },
  codeCard: {
    alignItems: "center",
    gap: 2,
    paddingVertical: 18,
    paddingHorizontal: 20,
    borderRadius: 20,
    backgroundColor: colors.brand,
  },
  codeLabel: {
    fontSize: 13,
    fontWeight: "700",
    letterSpacing: 1.3,
    textTransform: "uppercase",
    color: colors.ink,
  },
  // paddingLeft balances the trailing letter spacing so the code stays centered.
  code: {
    paddingLeft: 8,
    fontFamily: fonts.heading,
    fontSize: 60,
    lineHeight: 68,
    letterSpacing: 8,
    color: colors.ink,
  },
  codeHint: { fontSize: 15, lineHeight: 22, textAlign: "center", color: colors.ink },
  card: {
    gap: 14,
    padding: 20,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  cardTitle: { fontFamily: fonts.heading, fontSize: 22, lineHeight: 28, color: colors.ink },
  buzzedTitle: { fontFamily: fonts.heading, fontSize: 26, lineHeight: 32, color: colors.ink },
  row: { flexDirection: "row", alignItems: "center", gap: 12 },
  liveDot: { width: 12, height: 12, borderRadius: 6, backgroundColor: colors.buzzer },
  scoreLine: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "center",
    gap: 10,
  },
  myScore: { fontFamily: fonts.heading, fontSize: 36, lineHeight: 42, color: colors.ink },
});
