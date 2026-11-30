import { MaterialCommunityIcons, MaterialIcons } from "@expo/vector-icons";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Alert,
  Animated,
  Modal,
  PanResponder,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import SocialGate from "../../components/social/SocialGate";
import VibeCard from "../../components/social/VibeCard";
import { api } from "../../lib/api";
import { useI18n } from "../../lib/i18n";
import { countUse, isUsedUp, refreshPlan, usePlan } from "../../lib/plan";
import { makeStyles, useTheme } from "../../lib/theme-context";
import SkeletonList from "../../components/SkeletonList";
import { success, tap } from "../../lib/haptics";

const LOAD_MORE_AT = 3; // fetch more people when this few are left
const SWIPE_DISTANCE = 110; // drag this far (px) to decide
const SWIPE_SPEED = 0.8; // or flick this fast
const NEXT_SCALE = 0.94; // size of the card waiting behind

export default function Discover() {
  const styles = useStyles();
  return (
    <View style={styles.container}>
      <SocialGate>
        <Deck />
      </SocialGate>
    </View>
  );
}

/**
 * One person at a time as a "pass" card. "Let's go out" = like, "Skip" = pass.
 * Two people who both pick "Let's go out" get a chat (the match logic is on the server).
 */
function Deck() {
  const { colors: COLORS } = useTheme();
  const { t } = useI18n();
  const styles = useStyles();
  const router = useRouter();
  const [people, setPeople] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [match, setMatch] = useState(null); // { chat_id, user, person }
  const [busy, setBusy] = useState(false); // during the card animation
  const [lastSkipped, setLastSkipped] = useState(null); // the person "Undo" brings back
  const plan = usePlan();
  const seen = useRef(new Set()); // ids already shown, so a refill never repeats them
  const { width } = useWindowDimensions();
  // Card animation: drag position (tilts with it) and the next card growing into place
  const [pan] = useState(() => new Animated.ValueXY());
  const [scale] = useState(() => new Animated.Value(1));
  const decideRef = useRef(null);
  const rotate = pan.x.interpolate({ inputRange: [-width, 0, width], outputRange: ["-12deg", "0deg", "12deg"] });

  // Drag the card: right = connect, left = skip, a short drag springs back.
  // decideRef is only read inside the gesture callbacks, never while rendering
  // eslint-disable-next-line react-hooks/refs
  const [responder] = useState(() =>
    PanResponder.create({
      // Sideways drags belong to the swipe (taken before the card's vertical scroll
      // can claim them); up/down drags scroll the card
      onMoveShouldSetPanResponderCapture: (_, g) => Math.abs(g.dx) > 10 && Math.abs(g.dx) > Math.abs(g.dy) * 1.5,
      onPanResponderTerminationRequest: () => false,
      onPanResponderMove: Animated.event([null, { dx: pan.x, dy: pan.y }], { useNativeDriver: false }),
      onPanResponderRelease: (_, g) => {
        if (g.dx > SWIPE_DISTANCE || g.vx > SWIPE_SPEED) decideRef.current?.(true);
        else if (g.dx < -SWIPE_DISTANCE || g.vx < -SWIPE_SPEED) decideRef.current?.(false);
        else Animated.spring(pan, { toValue: { x: 0, y: 0 }, useNativeDriver: false, friction: 6 }).start();
      },
      onPanResponderTerminate: () =>
        Animated.spring(pan, { toValue: { x: 0, y: 0 }, useNativeDriver: false, friction: 6 }).start(),
    }),
  );

  const loadMore = useCallback(() => {
    return Promise.resolve()
      .then(() => {
        setLoading(true);
        return api("/api/discover");
      })
      .then((data) => {
        const fresh = data.filter((p) => !seen.current.has(p.id));
        fresh.forEach((p) => seen.current.add(p.id));
        setPeople((prev) => [...(prev ?? []), ...fresh]);
        setError(null);
      })
      .catch((err) => {
        setError(err.status === 0 ? t("common.cantConnect") : err.message);
        setPeople((prev) => prev ?? []);
      })
      .finally(() => setLoading(false));
  }, [t]);

  useEffect(() => {
    loadMore();
  }, [loadMore]);

  const openPaywall = (feature) => router.push({ pathname: "/paywall", params: { feature } });

  // The card flies off (right = connect, left = skip) and the next one grows into place
  const decide = (like) => {
    const person = people?.[0];
    if (!person || busy) return;
    // Free plan, out of Connects for today: the card springs back and Plus is offered
    if (like && isUsedUp(plan, "connects", "connects_per_day")) {
      Animated.spring(pan, { toValue: { x: 0, y: 0 }, useNativeDriver: false, friction: 6 }).start();
      openPaywall("connects");
      return;
    }
    setBusy(true);
    tap();
    Animated.timing(pan, {
      toValue: { x: (like ? 1 : -1) * width * 1.5, y: 40 },
      duration: 260,
      useNativeDriver: false,
    }).start(() => {
      const rest = people.filter((p) => p.id !== person.id);
      setPeople(rest);
      if (rest.length <= LOAD_MORE_AT && !loading) loadMore();
      pan.setValue({ x: 0, y: 0 });
      scale.setValue(NEXT_SCALE);
      Animated.spring(scale, { toValue: 1, useNativeDriver: false, bounciness: 4 }).start(() => setBusy(false));
      // Only the latest Skip can be undone
      setLastSkipped(like ? null : person);
      if (like) countUse("connects");

      api("/api/discover/swipe", { method: "POST", body: { target_id: person.id, like } })
        .then((result) => {
          if (result.match) {
            success();
            setMatch({ chat_id: result.chat_id, user: result.user, person });
          }
        })
        .catch((err) => {
          if (err.code === "daily_limit") {
            // The server says today's Connects are used up: put the person back
            refreshPlan();
            setPeople((prev) => [person, ...(prev ?? [])]);
            openPaywall("connects");
            return;
          }
          if (err.code !== "not_available") Alert.alert(t("discover.swipeError"), err.message);
        });
    });
  };

  // Plus: bring back the person you just skipped (Free: the paywall)
  const undoSkip = async () => {
    if (!lastSkipped || busy) return;
    if (!plan.features.undo_skip) {
      openPaywall("undo_skip");
      return;
    }
    try {
      await api("/api/discover/undo", { method: "POST", body: { target_id: lastSkipped.id } });
      setPeople((prev) => [lastSkipped, ...(prev ?? [])]);
      setLastSkipped(null);
    } catch (err) {
      if (err.code === "plus_required") {
        refreshPlan();
        openPaywall("undo_skip");
      } else {
        setLastSkipped(null);
        Alert.alert(t("discover.swipeError"), err.message);
      }
    }
  };
  const connectsLeft =
    plan.limits?.connects_per_day == null
      ? null
      : Math.max(0, plan.limits.connects_per_day - (plan.used_today?.connects ?? 0));

  // The drag handler always calls the latest decide()
  useEffect(() => {
    decideRef.current = decide;
  });

  const refresh = () => {
    seen.current = new Set();
    setPeople(null);
    loadMore();
  };

  const header = (
    <View style={styles.header}>
      <Text style={styles.title}>{t("discover.title")}</Text>
      <Text style={styles.subtitle}>{t("discover.subtitle")}</Text>
    </View>
  );

  if (!people) {
    return (
      <>
        {header}
        <View style={styles.centered}>
          <SkeletonList kind="discover" />
        </View>
      </>
    );
  }

  const person = people[0];
  const nextPerson = people[1];

  return (
    <>
      {header}
      <View style={styles.deck}>
        {!person ? (
          <View style={styles.centered}>
            {loading ? (
              <SkeletonList kind="discover" />
            ) : (
              <>
                <View style={styles.emptyIcon}>
                  <MaterialIcons name={error ? "cloud-off" : "people-outline"} size={36} color={COLORS.accent} />
                </View>
                <Text style={styles.emptyTitle}>{error ? error : t("discover.emptyTitle")}</Text>
                {!error && <Text style={styles.emptyText}>{t("discover.emptyText")}</Text>}
                {/* The last card was skipped: it can still be brought back */}
                {!!lastSkipped && (
                  <Pressable onPress={undoSkip} style={({ pressed }) => [styles.refresh, styles.undoEmpty, pressed && styles.pressed]}>
                    <MaterialIcons name={plan.features.undo_skip ? "undo" : "lock"} size={20} color={COLORS.accent} />
                    <Text style={[styles.refreshText, styles.undoEmptyText]}>{t("discover.undoLast")}</Text>
                  </Pressable>
                )}
                <Pressable onPress={refresh} style={({ pressed }) => [styles.refresh, pressed && styles.pressed]}>
                  <MaterialIcons name="refresh" size={20} color={COLORS.text} />
                  <Text style={styles.refreshText}>{t("discover.refresh")}</Text>
                </Pressable>
              </>
            )}
          </View>
        ) : (
          <>
            {/* The next person waits behind, slightly smaller */}
            {!!nextPerson && (
              <View
                key={`next-${nextPerson.id}`}
                style={[StyleSheet.absoluteFill, { transform: [{ scale: NEXT_SCALE }] }]}
                pointerEvents="none"
              >
                <VibeCard person={nextPerson} />
              </View>
            )}
            <Animated.View
              key={person.id}
              {...responder.panHandlers}
              style={[
                styles.cardWrap,
                { transform: [{ translateX: pan.x }, { translateY: pan.y }, { rotate }, { scale }] },
              ]}
            >
              <VibeCard person={person} />
            </Animated.View>
          </>
        )}
      </View>

      {!!person && (
        <View style={styles.actions}>
          <Pressable
            onPress={() => decide(false)}
            disabled={busy}
            style={({ pressed }) => [styles.skipButton, pressed && styles.pressed]}
            accessibilityRole="button"
          >
            <MaterialIcons name="close" size={18} color={COLORS.text} />
            <Text style={styles.skipText}>{t("discover.skip")}</Text>
          </Pressable>
          {/* Undo the last Skip (Plus; on Free it opens the paywall) */}
          {!!lastSkipped && (
            <Pressable
              onPress={undoSkip}
              disabled={busy}
              style={({ pressed }) => [styles.undoButton, pressed && styles.pressed]}
              accessibilityRole="button"
              accessibilityLabel={t("discover.undo")}
            >
              <MaterialIcons name="undo" size={20} color={COLORS.accent} />
              {!plan.features.undo_skip && (
                <View style={styles.undoLock}>
                  <MaterialIcons name="lock" size={10} color={COLORS.onAccent} />
                </View>
              )}
            </Pressable>
          )}
          <Pressable
            onPress={() => decide(true)}
            disabled={busy}
            style={({ pressed }) => [styles.goWrap, pressed && styles.pressed]}
            accessibilityRole="button"
          >
            <View style={[styles.goButton, { backgroundColor: COLORS.accent }]}>
              <MaterialCommunityIcons name="hand-wave" size={18} color={COLORS.onImage} />
              <Text style={styles.goText}>{t("discover.connect")}</Text>
            </View>
          </Pressable>
        </View>
      )}
      {/* Free plan: a quiet heads-up when only a few Connects are left today */}
      {!!person && connectsLeft != null && connectsLeft <= 5 && (
        <Text style={styles.leftToday}>{t("discover.connectsLeft", { count: connectsLeft })}</Text>
      )}

      <Modal visible={!!match} transparent animationType="fade" onRequestClose={() => setMatch(null)}>
        <View style={styles.matchBackdrop}>
          <View style={styles.matchCard}>
            <MaterialCommunityIcons name="hand-wave" size={34} color={COLORS.accentPink} />
            <Text style={styles.matchTitle}>{t("discover.matchTitle")}</Text>
            {match?.user?.profile_photo || match?.person?.profile_photo ? (
              <Image
                source={{ uri: match.user?.profile_photo || match.person.profile_photo }}
                style={styles.matchPhoto}
                contentFit="cover"
              />
            ) : (
              <View style={[styles.matchPhoto, styles.matchPhotoEmpty]}>
                <MaterialIcons name="person" size={56} color={COLORS.textSecondary} />
              </View>
            )}
            <Text style={styles.matchText}>
              {t("discover.matchText", { name: match?.person?.first_name || match?.person?.username || "" })}
            </Text>
            <Pressable
              onPress={() => {
                const chatId = match.chat_id;
                setMatch(null);
                router.push(`/protected/chat-folder/${chatId}`, { withAnchor: true });
              }}
              style={({ pressed }) => [styles.matchPrimary, pressed && styles.pressed]}
            >
              <Text style={styles.matchPrimaryText}>{t("discover.sendMessage")}</Text>
            </Pressable>
            <Pressable onPress={() => setMatch(null)} style={({ pressed }) => [styles.matchSecondary, pressed && styles.pressed]}>
              <Text style={styles.matchSecondaryText}>{t("discover.keepSwiping")}</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </>
  );
}

const useStyles = makeStyles((COLORS) => ({
  container: {
    flex: 1,
    backgroundColor: COLORS.background,
  },
  header: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 12,
  },
  title: {
    color: COLORS.text,
    fontSize: 26,
    fontWeight: "700",
  },
  subtitle: {
    color: COLORS.textSecondary,
    fontSize: 13,
    marginTop: 2,
  },
  deck: {
    flex: 1,
    marginHorizontal: 16,
  },
  cardWrap: {
    flex: 1,
  },
  actions: {
    flexDirection: "row",
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  skipButton: {
    flex: 1,
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surface,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  skipText: {
    color: COLORS.text,
    fontSize: 14,
    fontWeight: "700",
  },
  goWrap: {
    flex: 1.6,
  },
  undoEmpty: {
    backgroundColor: COLORS.accentSoft,
  },
  undoEmptyText: {
    color: COLORS.accent,
  },
  undoButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1.5,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surface,
  },
  undoLock: {
    position: "absolute",
    top: -3,
    right: -3,
    width: 18,
    height: 18,
    borderRadius: 9,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: COLORS.accent,
  },
  leftToday: {
    color: COLORS.textSecondary,
    fontSize: 12,
    textAlign: "center",
    marginTop: -4,
    marginBottom: 8,
  },
  goButton: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  goText: {
    color: COLORS.onImage,
    fontSize: 14,
    fontWeight: "700",
  },
  pressed: {
    opacity: 0.7,
  },
  centered: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
  },
  emptyIcon: {
    // Just the icon: no circle behind it
    alignItems: "center",
    justifyContent: "center",
  },
  emptyTitle: {
    color: COLORS.text,
    fontSize: 19,
    fontWeight: "700",
    textAlign: "center",
    marginTop: 16,
  },
  emptyText: {
    color: COLORS.textSecondary,
    fontSize: 14,
    lineHeight: 20,
    textAlign: "center",
    marginTop: 8,
  },
  refresh: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: 18,
    paddingVertical: 10,
    paddingHorizontal: 18,
    borderRadius: 10,
    backgroundColor: COLORS.surface,
  },
  refreshText: {
    color: COLORS.text,
    fontWeight: "700",
  },
  matchBackdrop: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
    backgroundColor: "rgba(0, 0, 0, 0.75)",
  },
  matchCard: {
    alignSelf: "stretch",
    alignItems: "center",
    padding: 24,
    borderRadius: 12,
    backgroundColor: COLORS.backgroundElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  matchTitle: {
    color: COLORS.accentPink,
    fontSize: 28,
    fontWeight: "700",
    marginTop: 6,
  },
  matchPhoto: {
    width: 130,
    height: 130,
    borderRadius: 65,
    marginTop: 18,
    borderWidth: 3,
    borderColor: COLORS.accent,
  },
  matchPhotoEmpty: {
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: COLORS.surface,
  },
  matchText: {
    color: COLORS.text,
    fontSize: 15,
    lineHeight: 21,
    textAlign: "center",
    marginTop: 16,
  },
  matchPrimary: {
    alignSelf: "stretch",
    minHeight: 50,
    marginTop: 20,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: COLORS.accent,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  matchPrimaryText: {
    color: COLORS.onAccent,
    fontSize: 16,
    fontWeight: "700",
  },
  matchSecondary: {
    marginTop: 12,
    padding: 8,
  },
  matchSecondaryText: {
    color: COLORS.textSecondary,
    fontSize: 15,
    fontWeight: "600",
  },
}));
