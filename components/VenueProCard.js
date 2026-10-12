import { MaterialCommunityIcons, MaterialIcons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { useRouter } from "expo-router";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { useI18n } from "../lib/i18n";
import { makeStyles, useTheme } from "../lib/theme-context";

/**
 * On the venue's own profile: its plan, and (Venue Pro) the Boost button with
 * how many boosts are left this month. A boost lists the venue first in the
 * venue list for 24 hours, marked "Trending".
 *   plan: from usePlan(); onBoost(): asks and boosts; boosting: request running
 */
export default function VenueProCard({ plan, onBoost, boosting }) {
  const { colors: COLORS, gradients: GRADIENTS } = useTheme();
  const { t, language } = useI18n();
  const styles = useStyles();
  const router = useRouter();
  const boosts = plan.venue?.boosts;

  // Free: what Pro gives, and a way into the paywall
  if (!plan.isVenuePro) {
    return (
      <Pressable
        onPress={() => router.push("/paywall")}
        style={({ pressed }) => [styles.card, styles.cardFree, pressed && styles.pressed]}
        accessibilityRole="button"
      >
        <LinearGradient colors={GRADIENTS.brand} start={{ x: 0, y: 1 }} end={{ x: 1, y: 0 }} style={styles.icon}>
          <MaterialCommunityIcons name="rocket-launch" size={22} color={COLORS.onAccent} />
        </LinearGradient>
        <View style={styles.text}>
          <Text style={styles.title}>{t("venuePro.title")}</Text>
          <Text style={styles.sub}>{t("venuePro.pitch")}</Text>
        </View>
        <MaterialIcons name="chevron-right" size={22} color={COLORS.placeholder} />
      </Pressable>
    );
  }

  const boostRunning = !!boosts?.active;
  // When the running boost ends, e.g. "Tue 21:30"
  const until = boosts?.active_until
    ? new Date(boosts.active_until).toLocaleString(language === "ka" ? "ka-GE" : "en-GB", {
        weekday: "short",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "";
  const left = boosts?.left ?? 0;
  return (
    <View style={styles.card}>
      <View style={styles.row}>
        <LinearGradient colors={GRADIENTS.brand} start={{ x: 0, y: 1 }} end={{ x: 1, y: 0 }} style={styles.icon}>
          <MaterialCommunityIcons name="rocket-launch" size={22} color={COLORS.onAccent} />
        </LinearGradient>
        <View style={styles.text}>
          <Text style={styles.title}>{t("venuePro.titleActive")}</Text>
          <Text style={styles.sub}>{t("venuePro.boostsLeft", { count: left, total: boosts?.limit ?? 7 })}</Text>
        </View>
        <Pressable onPress={() => router.push("/paywall")} hitSlop={8} accessibilityRole="button">
          <MaterialIcons name="info-outline" size={22} color={COLORS.textSecondary} />
        </Pressable>
      </View>

      {/* One dot per boost this month: filled = still available */}
      <View style={styles.dots}>
        {Array.from({ length: boosts?.limit ?? 7 }, (_, i) => (
          <View key={i} style={[styles.dot, i < left && styles.dotOn]} />
        ))}
      </View>

      {boostRunning ? (
        <View style={[styles.boostButton, styles.boostedButton]}>
          <MaterialCommunityIcons name="trending-up" size={18} color={COLORS.accent} />
          <Text style={styles.boostedText}>{t("venuePro.trendingUntil", { time: until })}</Text>
        </View>
      ) : (
        <Pressable
          onPress={onBoost}
          disabled={boosting || left === 0}
          style={({ pressed }) => [(boosting || left === 0) && styles.disabled, pressed && styles.pressed]}
          accessibilityRole="button"
        >
          <LinearGradient colors={GRADIENTS.brand} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={styles.boostButton}>
            {boosting ? (
              <ActivityIndicator color={COLORS.onAccent} />
            ) : (
              <>
                <MaterialCommunityIcons name="rocket-launch" size={18} color={COLORS.onAccent} />
                <Text style={styles.boostText}>{left === 0 ? t("venuePro.noBoosts") : t("venuePro.boostNow")}</Text>
              </>
            )}
          </LinearGradient>
        </Pressable>
      )}
      <Text style={styles.hint}>{t("venuePro.boostHint")}</Text>
    </View>
  );
}

const useStyles = makeStyles((COLORS) => ({
  card: {
    marginTop: 16,
    padding: 14,
    borderRadius: 18,
    backgroundColor: COLORS.surface,
    borderWidth: 1.5,
    borderColor: COLORS.accent,
  },
  cardFree: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  icon: {
    width: 44,
    height: 44,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  text: {
    flex: 1,
  },
  title: {
    color: COLORS.text,
    fontSize: 16,
    fontWeight: "800",
  },
  sub: {
    color: COLORS.textSecondary,
    fontSize: 13,
    marginTop: 2,
  },
  dots: {
    flexDirection: "row",
    gap: 6,
    marginTop: 14,
  },
  dot: {
    flex: 1,
    height: 6,
    borderRadius: 3,
    backgroundColor: COLORS.surfacePressed,
  },
  dotOn: {
    backgroundColor: COLORS.accent,
  },
  boostButton: {
    height: 46,
    marginTop: 14,
    borderRadius: 23,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  boostText: {
    color: COLORS.onAccent,
    fontSize: 15,
    fontWeight: "900",
  },
  boostedButton: {
    backgroundColor: COLORS.accentSoft,
  },
  boostedText: {
    color: COLORS.accent,
    fontSize: 15,
    fontWeight: "800",
  },
  hint: {
    color: COLORS.textSecondary,
    fontSize: 12,
    lineHeight: 17,
    marginTop: 8,
    textAlign: "center",
  },
  disabled: {
    opacity: 0.45,
  },
  pressed: {
    opacity: 0.7,
  },
}));
