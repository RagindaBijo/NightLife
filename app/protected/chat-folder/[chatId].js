import { MaterialCommunityIcons, MaterialIcons } from "@expo/vector-icons";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { useFocusEffect, useLocalSearchParams, useNavigation, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Alert, FlatList, Platform, Pressable, Text, TextInput, View } from "react-native";
import { KeyboardAvoidingView, useReanimatedKeyboardAnimation } from "react-native-keyboard-controller";
import Animated, { interpolate, useAnimatedStyle } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import OptionsSheet from "../../../components/OptionsSheet";
import ReportSheet from "../../../components/ReportSheet";
import { API_URL, api, getSession } from "../../../lib/api";
import { formatClock, formatTimeLeft } from "../../../lib/format";
import { useI18n } from "../../../lib/i18n";
import { musicIcon, musicLabel, placeIcon, placeLabel } from "../../../lib/preferences";
import { makeStyles, useTheme } from "../../../lib/theme-context";
import { refreshUnread } from "../../../lib/unread";
import { usePlan } from "../../../lib/plan";

const WS_URL = API_URL.replace(/^http/, "ws");
const MESSAGE_MAX = 1000;
const GROUP_GAP_MS = 5 * 60 * 1000; // messages closer than this stack together
const SEPARATOR_GAP_MS = 30 * 60 * 1000; // a time label after a longer pause

/**
 * One conversation, full screen (the tab bar is hidden here). The input bar
 * rides exactly on top of the keyboard (react-native-keyboard-controller).
 * Sending is instant: the message shows right away and is confirmed by the
 * server a moment later.
 */
export default function ChatDetail() {
  const { chatId } = useLocalSearchParams();
  const router = useRouter();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { colors: COLORS, gradients: GRADIENTS } = useTheme();
  const { t } = useI18n();
  const styles = useStyles();
  const [chat, setChat] = useState(null); // { id, created_at, expires_at, user, source }
  const [me, setMe] = useState(null);
  const [shared, setShared] = useState({ music: [], places: [] }); // tastes in common
  const [messages, setMessages] = useState([]); // oldest → newest (server messages)
  const [pending, setPending] = useState([]); // sent, waiting for the server: { tempId, body }
  const [hasOlder, setHasOlder] = useState(true);
  const [ended, setEnded] = useState(false);
  const [error, setError] = useState(null);
  const [text, setText] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const [reportTarget, setReportTarget] = useState(null);
  const plan = usePlan();
  const [now, setNow] = useState(() => Date.now());
  const loadingOlder = useRef(false);
  const tempIds = useRef(0);

  // Full-screen conversation: hide the tab bar while this screen is shown, and
  // put back the same style as in app/protected/_layout.js when leaving
  useFocusEffect(
    useCallback(() => {
      const tabs = navigation.getParent();
      tabs?.setOptions({ tabBarStyle: { display: "none" } });
      return () =>
        tabs?.setOptions({
          tabBarStyle: { backgroundColor: COLORS.background, borderTopColor: COLORS.border },
        });
    }, [navigation, COLORS.background, COLORS.border]),
  );

  // Below the input bar: the home-indicator space while the keyboard is down,
  // shrinking to nothing as the keyboard (which covers that space) comes up
  const { progress } = useReanimatedKeyboardAnimation();
  const bottomSpacer = useAnimatedStyle(() => ({
    height: interpolate(progress.value, [0, 1], [Math.max(insets.bottom, 8), 8]),
  }));

  const addMessages = useCallback(
    (incoming) =>
      setMessages((prev) => {
        const ids = new Set(prev.map((m) => m.id));
        const fresh = incoming.filter((m) => !ids.has(m.id));
        return fresh.length ? [...prev, ...fresh].sort((a, b) => a.id - b.id) : prev;
      }),
    [],
  );

  const handleError = useCallback(
    (err) => {
      if (err.code === "chat_ended" || err.status === 410) setEnded(true);
      else setError(err.status === 0 ? t("common.cantConnect") : err.message);
    },
    [t],
  );

  // First load: chat info, latest messages, who I am, and what we both like
  useEffect(() => {
    Promise.all([api(`/api/chats/${chatId}`), api(`/api/chats/${chatId}/messages`), getSession()])
      .then(async ([info, latest, session]) => {
        setChat(info);
        setMe(Number(session?.userId));
        addMessages(latest);
        setHasOlder(latest.length === 50);
        // Tastes in common for the intro card (a failure just hides that part)
        try {
          const [mine, theirs] = await Promise.all([
            api(`/api/user/${session.userId}`),
            api(`/api/user/${info.user.id}`),
          ]);
          setShared({
            music: (theirs.music ?? []).filter((key) => (mine.music ?? []).includes(key)),
            places: (theirs.venue_types ?? []).filter((key) => (mine.venue_types ?? []).includes(key)),
          });
        } catch {
          // intro card without the "you both like" part
        }
      })
      .catch(handleError);
  }, [chatId, addMessages, handleError]);

  // Live updates over a WebSocket (reconnects while the screen is open)
  useEffect(() => {
    if (!chat || ended) return undefined;
    let socket = null;
    let pingTimer = null;
    let retryTimer = null;
    let closed = false;
    let attempt = 0;

    const connect = async () => {
      const session = await getSession();
      if (closed || !session) return;
      socket = new WebSocket(`${WS_URL}/api/chats/${chatId}/ws`, null, {
        headers: { Authorization: `Bearer ${session.token}` },
      });
      socket.onopen = () => {
        attempt = 0;
        pingTimer = setInterval(() => socket?.readyState === 1 && socket.send("ping"), 30000);
        // Catch up on anything sent while disconnected
        api(`/api/chats/${chatId}/messages`).then(addMessages, handleError);
      };
      socket.onmessage = (event) => {
        if (event.data === "pong") return;
        try {
          const data = JSON.parse(event.data);
          if (data.type === "message") addMessages([data.message]);
          if (data.type === "ended") setEnded(true);
        } catch {
          // not ours
        }
      };
      socket.onclose = () => {
        clearInterval(pingTimer);
        if (closed) return;
        attempt += 1;
        retryTimer = setTimeout(connect, Math.min(30000, 1000 * 2 ** attempt));
      };
    };
    connect();

    return () => {
      closed = true;
      clearInterval(pingTimer);
      clearTimeout(retryTimer);
      socket?.close();
    };
  }, [chat, chatId, ended, addMessages, handleError]);

  // Mark the newest message from the other person as read
  const lastTheirs = [...messages].reverse().find((m) => m.sender_id !== me);
  useEffect(() => {
    if (!lastTheirs || ended) return;
    api(`/api/chats/${chatId}/read`, { method: "PUT", body: { message_id: lastTheirs.id } })
      .then(refreshUnread)
      .catch(() => {});
  }, [lastTheirs?.id, chatId, ended]); // eslint-disable-line react-hooks/exhaustive-deps

  // Countdown: refresh every minute, and end the chat when time is up
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60000);
    return () => clearInterval(timer);
  }, []);
  const timeUp = !!chat && new Date(chat.expires_at).getTime() <= now;
  const isEnded = ended || timeUp;

  const loadOlder = () => {
    if (!hasOlder || loadingOlder.current || messages.length === 0) return;
    loadingOlder.current = true;
    api(`/api/chats/${chatId}/messages?before=${messages[0].id}`)
      .then((older) => {
        addMessages(older);
        setHasOlder(older.length === 50);
      })
      .catch(handleError)
      .finally(() => {
        loadingOlder.current = false;
      });
  };

  // Instant send: clear the box and show the message at once (faded until the
  // server confirms). If it fails, the text goes back into the box.
  const send = async () => {
    const body = text.trim();
    if (!body || isEnded) return;
    tempIds.current += 1;
    const tempId = `temp-${tempIds.current}`;
    setPending((prev) => [...prev, { tempId, body }]);
    setText("");
    try {
      const saved = await api(`/api/chats/${chatId}/messages`, { method: "POST", body: { body } });
      addMessages([saved]);
    } catch (err) {
      setText((current) => current || body);
      if (err.code === "chat_ended" || err.status === 410) setEnded(true);
      else Alert.alert(t("chat.sendError"), err.message);
    } finally {
      setPending((prev) => prev.filter((p) => p.tempId !== tempId));
    }
  };

  const endChat = () =>
    Alert.alert(t("chat.endTitle"), t("chat.endMessage"), [
      { text: t("common.cancel"), style: "cancel" },
      {
        text: t("chat.endChat"),
        style: "destructive",
        onPress: async () => {
          try {
            await api(`/api/chats/${chatId}`, { method: "DELETE" });
          } catch {
            // already ended
          }
          refreshUnread();
          router.back(); // to the chat list, which reloads when shown
        },
      },
    ]);

  const block = () =>
    Alert.alert(t("block.confirmTitle", { name: chat.user.username }), t("block.confirmMessage"), [
      { text: t("common.cancel"), style: "cancel" },
      {
        text: t("block.block"),
        style: "destructive",
        onPress: async () => {
          try {
            await api(`/api/users/${chat.user.id}/block`, { method: "PUT" });
            router.back();
          } catch (err) {
            Alert.alert(t("block.error"), err.message);
          }
        },
      },
    ]);

  // Plus: keep this chat so it doesn't disappear (Free: the paywall)
  const keepChat = async () => {
    if (!plan.features.keep_chats) {
      router.push({ pathname: "/paywall", params: { feature: "keep_chats" } });
      return;
    }
    try {
      const result = await api(`/api/chats/${chatId}/keep`, { method: "PUT" });
      setChat((prev) => ({ ...prev, ...result }));
    } catch (err) {
      if (err.code === "kept_limit") {
        Alert.alert(t("chat.keptLimitTitle"), t("chat.keptLimitText", { count: plan.limits?.kept_chats ?? 3 }));
      }
      else if (err.code === "plus_required") router.push({ pathname: "/paywall", params: { feature: "keep_chats" } });
      else Alert.alert(t("chat.sendError"), err.message);
    }
  };
  const stopKeeping = async () => {
    try {
      const result = await api(`/api/chats/${chatId}/keep`, { method: "DELETE" });
      setChat((prev) => ({ ...prev, ...result }));
    } catch (err) {
      Alert.alert(t("chat.sendError"), err.message);
    }
  };

  const person = chat?.user;
  const kept = !!chat?.kept;
  const total = chat ? new Date(chat.expires_at) - new Date(chat.created_at) : 1;
  const left = chat ? Math.max(0, new Date(chat.expires_at) - now) : 0;
  const urgent = !kept && left < 3 * 3600 * 1000;

  const avatar = (size, ring = false) => {
    const image = person?.profile_photo ? (
      <Image
        source={{ uri: person.profile_photo }}
        style={{ width: size, height: size, borderRadius: size / 2 }}
        contentFit="cover"
      />
    ) : (
      <View style={[styles.avatarEmpty, { width: size, height: size, borderRadius: size / 2 }]}>
        <MaterialIcons name="person" size={size * 0.55} color={COLORS.textSecondary} />
      </View>
    );
    if (!ring) return image;
    return (
      <LinearGradient colors={GRADIENTS.brand} style={{ padding: 2, borderRadius: size }}>
        <View style={{ padding: 2, borderRadius: size, backgroundColor: COLORS.backgroundElevated }}>{image}</View>
      </LinearGradient>
    );
  };

  const header = (
    <View style={styles.header}>
      <View style={styles.headerRow}>
        <Pressable
          onPress={() => router.back()}
          hitSlop={10}
          style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}
          accessibilityRole="button"
          accessibilityLabel={t("common.goBack")}
        >
          <MaterialIcons name={Platform.OS === "ios" ? "arrow-back-ios-new" : "arrow-back"} size={22} color={COLORS.text} />
        </Pressable>
        {person ? (
          <Pressable
            onPress={() => router.push(`/user/${person.id}`)}
            style={({ pressed }) => [styles.headerPerson, pressed && styles.pressed]}
            accessibilityRole="button"
          >
            {avatar(38, true)}
            <View style={styles.headerText}>
              <Text style={styles.headerName} numberOfLines={1}>
                {person.first_name || person.username}
              </Text>
              <View style={styles.headerSubRow}>
                <MaterialIcons
                  name={kept && !isEnded ? "push-pin" : "hourglass-bottom"}
                  size={12}
                  color={kept && !isEnded ? COLORS.accent : urgent || isEnded ? COLORS.accentPink : COLORS.textSecondary}
                />
                <Text
                  style={[styles.headerSub, (urgent || isEnded) && styles.headerSubUrgent, kept && !isEnded && styles.headerSubKept]}
                  numberOfLines={1}
                >
                  {isEnded
                    ? t("chat.ended")
                    : kept
                      ? t("chat.keptForever")
                      : t("chat.disappearsIn", { time: formatTimeLeft(chat.expires_at, now) })}
                </Text>
              </View>
            </View>
          </Pressable>
        ) : (
          <View style={styles.headerPerson} />
        )}
        {person && (
          <Pressable
            onPress={() => setMenuOpen(true)}
            hitSlop={10}
            style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}
            accessibilityRole="button"
            accessibilityLabel={t("block.moreOptions")}
          >
            <MaterialIcons name="more-vert" size={24} color={COLORS.text} />
          </Pressable>
        )}
      </View>
      {/* Time left: drains as the chat gets older */}
      <View style={styles.timerTrack}>
        {!!chat && (
          <LinearGradient
            colors={GRADIENTS.brand}
            start={{ x: 0, y: 0.5 }}
            end={{ x: 1, y: 0.5 }}
            style={[styles.timerFill, { width: `${isEnded ? 0 : kept ? 100 : Math.max(2, (left / total) * 100)}%` }]}
          />
        )}
      </View>
    </View>
  );

  if (!chat) {
    return (
      <View style={[styles.container, { paddingBottom: insets.bottom }]}>
        {header}
        <View style={styles.centered}>
          {ended ? (
            <EndedNotice onBack={() => router.back()} />
          ) : error ? (
            <Text style={styles.notice}>{error}</Text>
          ) : (
            <ActivityIndicator size="large" color={COLORS.accent} />
          )}
        </View>
      </View>
    );
  }

  // Rows: server messages, then my pending ones. Consecutive messages from the
  // same person stick together; a time label appears after a longer pause.
  const all = [
    ...messages.map((m) => ({ ...m, key: String(m.id) })),
    ...pending.map((p) => ({
      key: p.tempId,
      sender_id: me,
      body: p.body,
      create_date: new Date().toISOString(),
      pending: true,
    })),
  ];
  const rows = all.map((message, i) => {
    const prev = all[i - 1];
    const next = all[i + 1];
    const time = new Date(message.create_date).getTime();
    const gapBefore = prev ? time - new Date(prev.create_date).getTime() : Infinity;
    const gapAfter = next ? new Date(next.create_date).getTime() - time : Infinity;
    return {
      message,
      mine: message.sender_id === me,
      separator: gapBefore > SEPARATOR_GAP_MS,
      first: !prev || prev.sender_id !== message.sender_id || gapBefore > GROUP_GAP_MS,
      last: !next || next.sender_id !== message.sender_id || gapAfter > GROUP_GAP_MS,
    };
  });

  const intro = (
    <View style={styles.intro}>
      {avatar(84, true)}
      <Text style={styles.introTitle}>
        {t(`chat.introTitle.${chat.source}`, { name: person.first_name || person.username })}
      </Text>
      <Text style={styles.introText}>
        {kept ? t("chat.introKept") : t("chat.introText", { count: Math.round(total / 3600000) })}
      </Text>
      {(shared.music.length > 0 || shared.places.length > 0) && (
        <View style={styles.introShared}>
          <Text style={styles.introLabel}>{t("chat.bothLike")}</Text>
          <View style={styles.introChips}>
            {shared.music.map((key) => (
              <View key={`m-${key}`} style={styles.introChip}>
                <MaterialCommunityIcons name={musicIcon(key)} size={13} color={COLORS.accent} />
                <Text style={styles.introChipText}>{musicLabel(key)}</Text>
              </View>
            ))}
            {shared.places.map((key) => (
              <View key={`p-${key}`} style={styles.introChip}>
                <MaterialCommunityIcons name={placeIcon(key)} size={13} color={COLORS.accent} />
                <Text style={styles.introChipText}>{placeLabel(key)}</Text>
              </View>
            ))}
          </View>
        </View>
      )}
    </View>
  );

  const canSend = !!text.trim();

  return (
    <View style={styles.container}>
      {header}
      {/* automaticOffset: measure where this view really sits on the screen (below
          the status bar and header), so the composer lands exactly on the keyboard */}
      <KeyboardAvoidingView behavior="padding" automaticOffset style={styles.flex}>
        <FlatList
          style={styles.flex}
          contentContainerStyle={styles.listContent}
          data={[...rows].reverse()}
          inverted
          keyExtractor={(row) => row.message.key}
          onEndReached={loadOlder}
          onEndReachedThreshold={0.3}
          keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
          keyboardShouldPersistTaps="handled"
          // The list is upside down, so the "footer" is at the top: the intro card
          ListFooterComponent={hasOlder && messages.length >= 50 ? null : intro}
          renderItem={({ item }) => (
            <View>
              {item.separator && (
                <Text style={styles.separator}>{dayAndTime(item.message.create_date, t)}</Text>
              )}
              <View
                style={[
                  styles.bubbleRow,
                  item.mine ? styles.bubbleRowMine : styles.bubbleRowTheirs,
                  item.first ? styles.groupStart : styles.groupMiddle,
                ]}
              >
                {/* Their small photo next to the last bubble of each group */}
                {!item.mine && <View style={styles.sideAvatar}>{item.last && avatar(28)}</View>}
                {item.mine ? (
                  <LinearGradient
                    colors={GRADIENTS.brand}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 1 }}
                    style={[
                      styles.bubble,
                      styles.bubbleMine,
                      !item.first && styles.bubbleMineAfter,
                      !item.last && styles.bubbleMineBefore,
                      item.message.pending && styles.bubblePending,
                    ]}
                  >
                    <Text style={styles.bubbleTextMine}>{item.message.body}</Text>
                  </LinearGradient>
                ) : (
                  <View
                    style={[
                      styles.bubble,
                      styles.bubbleTheirs,
                      !item.first && styles.bubbleTheirsAfter,
                      !item.last && styles.bubbleTheirsBefore,
                    ]}
                  >
                    <Text style={styles.bubbleText}>{item.message.body}</Text>
                  </View>
                )}
              </View>
              {item.last && (
                <View style={[styles.metaRow, item.mine ? styles.metaRowMine : styles.metaRowTheirs]}>
                  {item.message.pending ? (
                    <MaterialIcons name="schedule" size={12} color={COLORS.textSecondary} />
                  ) : (
                    <Text style={styles.metaText}>{formatClock(new Date(item.message.create_date))}</Text>
                  )}
                </View>
              )}
            </View>
          )}
        />

        {isEnded ? (
          <View style={styles.endedBar}>
            <EndedNotice onBack={() => router.back()} />
          </View>
        ) : (
          <View style={styles.composer}>
            <View style={styles.inputPill}>
              <TextInput
                style={styles.input}
                value={text}
                onChangeText={setText}
                placeholder={t("chat.messagePlaceholder")}
                placeholderTextColor={COLORS.placeholder}
                selectionColor={COLORS.accent}
                multiline
                maxLength={MESSAGE_MAX}
                textAlignVertical="center"
              />
              {text.length > MESSAGE_MAX - 100 && (
                <Text style={styles.counter}>{MESSAGE_MAX - text.length}</Text>
              )}
              <Pressable
                onPress={send}
                disabled={!canSend}
                hitSlop={6}
                style={({ pressed }) => [styles.sendWrap, pressed && canSend && styles.pressed]}
                accessibilityRole="button"
                accessibilityLabel={t("chat.send")}
                accessibilityState={{ disabled: !canSend }}
              >
                {canSend ? (
                  <LinearGradient colors={GRADIENTS.brand} style={styles.sendButton}>
                    <MaterialIcons name="arrow-upward" size={20} color={COLORS.onImage} />
                  </LinearGradient>
                ) : (
                  <View style={[styles.sendButton, styles.sendButtonIdle]}>
                    <MaterialIcons name="arrow-upward" size={20} color={COLORS.textSecondary} />
                  </View>
                )}
              </Pressable>
            </View>
          </View>
        )}
        <Animated.View style={[styles.bottomFill, bottomSpacer]} />
      </KeyboardAvoidingView>

      <OptionsSheet
        visible={menuOpen}
        title={person ? `@${person.username}` : undefined}
        onClose={() => setMenuOpen(false)}
        options={[
          { label: t("chat.viewProfile"), icon: "person-outline", onPress: () => router.push(`/user/${person.id}`) },
          {
            label: t("report.reportUser"),
            icon: "flag",
            onPress: () => setReportTarget({ type: "user", id: person.id, name: `@${person.username}` }),
          },
          // Keep / stop keeping (only the person who kept it can stop). Opened a moment
          // later, once the menu has closed (a new screen can't open while it fades out)
          ...(isEnded || (kept && !chat?.kept_by_me)
            ? []
            : [
                kept
                  ? { label: t("chat.stopKeeping"), icon: "push-pin", onPress: stopKeeping }
                  : { label: t("chat.keepChat"), icon: "push-pin", onPress: () => setTimeout(keepChat, 350) },
              ]),
          { label: t("block.block"), icon: "block", destructive: true, onPress: block },
          ...(isEnded ? [] : [{ label: t("chat.endChat"), icon: "logout", destructive: true, onPress: endChat }]),
        ]}
      />
      <ReportSheet target={reportTarget} onClose={() => setReportTarget(null)} />
    </View>
  );
}

/** "Today · 21:04", "Yesterday · 23:10" or "3 Oct · 01:15". */
function dayAndTime(iso, t) {
  const date = new Date(iso);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  const day =
    date.toDateString() === today.toDateString()
      ? t("time.today")
      : date.toDateString() === yesterday.toDateString()
        ? t("chat.yesterday")
        : `${date.getDate()} ${t("months.short")[date.getMonth()]}`;
  return `${day} · ${formatClock(date)}`;
}

function EndedNotice({ onBack }) {
  const { colors: COLORS } = useTheme();
  const { t } = useI18n();
  const styles = useStyles();
  return (
    <View style={styles.ended}>
      <View style={styles.endedIcon}>
        <MaterialIcons name="hourglass-bottom" size={24} color={COLORS.accentPink} />
      </View>
      <Text style={styles.endedTitle}>{t("chat.endedTitle")}</Text>
      <Text style={styles.notice}>{t("chat.endedText")}</Text>
      <Pressable onPress={onBack} style={({ pressed }) => [styles.endedButton, pressed && styles.pressed]}>
        <Text style={styles.endedButtonText}>{t("chat.backToChats")}</Text>
      </Pressable>
    </View>
  );
}

const BUBBLE_RADIUS = 20;
const BUBBLE_TIGHT = 6;

const useStyles = makeStyles((COLORS) => ({
  container: {
    flex: 1,
    backgroundColor: COLORS.background,
  },
  flex: {
    flex: 1,
  },

  // Header
  header: {
    backgroundColor: COLORS.backgroundElevated,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 6,
    paddingVertical: 8,
  },
  iconButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
  },
  headerPerson: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  headerText: {
    flex: 1,
  },
  headerName: {
    color: COLORS.text,
    fontSize: 16,
    fontWeight: "800",
  },
  headerSubRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    marginTop: 1,
  },
  headerSub: {
    color: COLORS.textSecondary,
    fontSize: 12,
    fontWeight: "600",
  },
  headerSubUrgent: {
    color: COLORS.accentPink,
  },
  headerSubKept: {
    color: COLORS.accent,
  },
  timerTrack: {
    height: 2,
  },
  timerFill: {
    height: "100%",
  },
  avatarEmpty: {
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: COLORS.surface,
  },

  // Messages
  listContent: {
    paddingHorizontal: 10,
    paddingVertical: 12,
    flexGrow: 1,
  },
  separator: {
    alignSelf: "center",
    color: COLORS.textSecondary,
    fontSize: 12,
    fontWeight: "600",
    marginVertical: 14,
  },
  bubbleRow: {
    flexDirection: "row",
    alignItems: "flex-end",
  },
  bubbleRowMine: {
    justifyContent: "flex-end",
    paddingLeft: 56,
  },
  bubbleRowTheirs: {
    justifyContent: "flex-start",
    paddingRight: 56,
  },
  groupStart: {
    marginTop: 10,
  },
  groupMiddle: {
    marginTop: 2,
  },
  sideAvatar: {
    width: 28,
    marginRight: 6,
  },
  bubble: {
    flexShrink: 1,
    paddingVertical: 9,
    paddingHorizontal: 14,
    borderRadius: BUBBLE_RADIUS,
  },
  bubbleMine: {
    borderBottomRightRadius: BUBBLE_TIGHT,
  },
  // A bubble with one of mine above / below it gets a tight corner on that side
  bubbleMineAfter: {
    borderTopRightRadius: BUBBLE_TIGHT,
  },
  bubbleMineBefore: {
    borderBottomRightRadius: BUBBLE_TIGHT,
  },
  bubblePending: {
    opacity: 0.6,
  },
  bubbleTheirs: {
    backgroundColor: COLORS.surface,
    borderBottomLeftRadius: BUBBLE_TIGHT,
  },
  bubbleTheirsAfter: {
    borderTopLeftRadius: BUBBLE_TIGHT,
  },
  bubbleTheirsBefore: {
    borderBottomLeftRadius: BUBBLE_TIGHT,
  },
  bubbleText: {
    color: COLORS.text,
    fontSize: 15,
    lineHeight: 21,
  },
  bubbleTextMine: {
    color: "#FFFFFF",
    fontSize: 15,
    lineHeight: 21,
  },
  metaRow: {
    flexDirection: "row",
    marginTop: 3,
  },
  metaRowMine: {
    justifyContent: "flex-end",
    marginRight: 6,
  },
  metaRowTheirs: {
    marginLeft: 40,
  },
  metaText: {
    color: COLORS.textSecondary,
    fontSize: 11,
  },

  // Intro card (top of the conversation)
  intro: {
    alignItems: "center",
    paddingTop: 20,
    paddingBottom: 28,
    paddingHorizontal: 20,
  },
  introTitle: {
    color: COLORS.text,
    fontSize: 18,
    fontWeight: "800",
    textAlign: "center",
    marginTop: 12,
  },
  introText: {
    color: COLORS.textSecondary,
    fontSize: 13,
    lineHeight: 18,
    textAlign: "center",
    marginTop: 4,
  },
  introShared: {
    alignSelf: "stretch",
    alignItems: "center",
    marginTop: 16,
    padding: 12,
    borderRadius: 16,
    backgroundColor: COLORS.surface,
  },
  introLabel: {
    color: COLORS.textSecondary,
    fontSize: 12,
    fontWeight: "800",
    letterSpacing: 0.4,
  },
  introChips: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "center",
    gap: 6,
    marginTop: 8,
  },
  introChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingVertical: 4,
    paddingHorizontal: 10,
    borderRadius: 14,
    backgroundColor: COLORS.accentSoft,
  },
  introChipText: {
    color: COLORS.accent,
    fontSize: 13,
    fontWeight: "700",
  },

  // Composer
  composer: {
    paddingHorizontal: 10,
    paddingTop: 8,
    backgroundColor: COLORS.background,
  },
  inputPill: {
    flexDirection: "row",
    alignItems: "flex-end",
    minHeight: 48,
    paddingLeft: 16,
    paddingRight: 5,
    paddingVertical: 5,
    borderRadius: 24,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  input: {
    flex: 1,
    minHeight: 38,
    maxHeight: 120,
    paddingTop: Platform.OS === "ios" ? 10 : 8,
    paddingBottom: Platform.OS === "ios" ? 10 : 8,
    paddingHorizontal: 0,
    color: COLORS.text,
    fontSize: 15,
    lineHeight: 20,
  },
  counter: {
    color: COLORS.textSecondary,
    fontSize: 11,
    marginBottom: 12,
    marginHorizontal: 6,
  },
  sendWrap: {
    marginLeft: 6,
  },
  sendButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
  },
  sendButtonIdle: {
    backgroundColor: COLORS.surfacePressed,
  },
  bottomFill: {
    backgroundColor: COLORS.background,
  },

  // States
  notice: {
    color: COLORS.textSecondary,
    fontSize: 14,
    lineHeight: 20,
    textAlign: "center",
  },
  pressed: {
    opacity: 0.6,
  },
  centered: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
  },
  endedBar: {
    padding: 16,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    backgroundColor: COLORS.backgroundElevated,
  },
  ended: {
    alignItems: "center",
    gap: 6,
  },
  endedIcon: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: COLORS.surface,
  },
  endedTitle: {
    color: COLORS.text,
    fontSize: 17,
    fontWeight: "800",
  },
  endedButton: {
    marginTop: 8,
    paddingVertical: 10,
    paddingHorizontal: 18,
    borderRadius: 14,
    backgroundColor: COLORS.surface,
  },
  endedButtonText: {
    color: COLORS.text,
    fontWeight: "700",
  },
}));
