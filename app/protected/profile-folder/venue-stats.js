import { MaterialCommunityIcons, MaterialIcons } from "@expo/vector-icons";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api } from "../../../lib/api";
import { formatEventTime } from "../../../lib/format";
import { useI18n } from "../../../lib/i18n";
import { makeStyles, useTheme } from "../../../lib/theme-context";
import SkeletonList from "../../../components/SkeletonList";
import { tap } from "../../../lib/haptics";

/**
 * Venue Pro: the full stats dashboard (GET /api/venue/me/stats) — views over
 * the last 30 days, visitors, followers and favorites, rating, posts, events.
 */
export default function VenueStats() {
  const { colors: COLORS } = useTheme();
  const { t } = useI18n();
  const styles = useStyles();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [stats, setStats] = useState(null);
  const [error, setError] = useState(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(
    () =>
      api("/api/venue/me/stats").then(
        (data) => {
          setStats(data);
          setError(null);
        },
        (err) => setError(err.code === "pro_required" ? t("venuePro.statsLocked") : err.message),
      ),
    [t],
  );
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const header = (
    <View style={[styles.header, { paddingTop: insets.top + 6 }]}>
      <Pressable
        onPress={() => router.back()}
        hitSlop={10}
        style={({ pressed }) => [styles.back, pressed && styles.pressed]}
        accessibilityRole="button"
        accessibilityLabel={t("common.goBack")}
      >
        <MaterialIcons name="arrow-back" size={24} color={COLORS.text} />
      </Pressable>
      <Text style={styles.title}>{t("venuePro.statsTitle")}</Text>
    </View>
  );

  if (!stats) {
    return (
      <View style={styles.container}>
        {header}
        <View style={styles.centered}>
          {error ? <Text style={styles.muted}>{error}</Text> : <SkeletonList kind="stats" />}
        </View>
      </View>
    );
  }

  const max = Math.max(1, ...stats.views_by_day.map((d) => d.views));
  const tiles = [
    { icon: "eye-outline", value: stats.views_30d, label: t("venuePro.views30"), sub: t("venuePro.last7", { count: stats.views_7d }) },
    { icon: "account-group-outline", value: stats.visitors_30d, label: t("venuePro.visitors30") },
    { icon: "account-plus-outline", value: stats.followers_30d, label: t("venuePro.newFollowers") },
    { icon: "star-outline", value: stats.favorites_30d, label: t("venuePro.newFavorites") },
  ];
  const totals = [
    { label: t("venuePro.followers"), value: stats.followers },
    { label: t("venuePro.favorites"), value: stats.favorites },
    { label: t("venuePro.rating"), value: stats.rating_count ? `${stats.rating_avg} (${stats.rating_count})` : t("venuePro.noRating") },
    { label: t("venuePro.reviews"), value: stats.reviews },
    { label: t("venuePro.posts30"), value: stats.posts_30d },
    { label: t("venuePro.likes30"), value: stats.post_likes_30d },
  ];

  return (
    <View style={styles.container}>
      {header}
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 24 }]}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={async () => {
              tap();
              setRefreshing(true);
              await load();
              setRefreshing(false);
            }}
            tintColor={COLORS.accent}
            colors={[COLORS.accent]}
          />
        }
      >
        {/* Last 30 days at a glance */}
        <View style={styles.tiles}>
          {tiles.map((tile) => (
            <View key={tile.label} style={styles.tile}>
              <MaterialCommunityIcons name={tile.icon} size={20} color={COLORS.accent} />
              <Text style={styles.tileValue}>{tile.value ?? 0}</Text>
              <Text style={styles.tileLabel}>{tile.label}</Text>
              {!!tile.sub && <Text style={styles.tileSub}>{tile.sub}</Text>}
            </View>
          ))}
        </View>

        {/* Views per day */}
        <View style={styles.card}>
          <Text style={styles.cardTitle}>{t("venuePro.viewsPerDay")}</Text>
          <View style={styles.chart}>
            {stats.views_by_day.map((d) => (
              <View key={d.day} style={styles.barSlot}>
                <View style={[styles.bar, { height: `${Math.max(3, (d.views / max) * 100)}%` }, d.views === 0 && styles.barEmpty]} />
              </View>
            ))}
          </View>
          <View style={styles.chartAxis}>
            <Text style={styles.axisText}>{t("venuePro.daysAgo", { count: 30 })}</Text>
            <Text style={styles.axisText}>{t("venuePro.today")}</Text>
          </View>
        </View>

        {/* Totals */}
        <View style={styles.card}>
          <Text style={styles.cardTitle}>{t("venuePro.totals")}</Text>
          {totals.map((row, i) => (
            <View key={row.label} style={[styles.row, i > 0 && styles.rowDivider]}>
              <Text style={styles.rowLabel}>{row.label}</Text>
              <Text style={styles.rowValue}>{row.value ?? 0}</Text>
            </View>
          ))}
        </View>

        {/* Events and how many are going */}
        <View style={styles.card}>
          <Text style={styles.cardTitle}>{t("venuePro.events")}</Text>
          {stats.events.length === 0 ? (
            <Text style={styles.muted}>{t("venuePro.noEvents")}</Text>
          ) : (
            stats.events.map((event, i) => (
              <View key={event.id} style={[styles.row, i > 0 && styles.rowDivider]}>
                <View style={styles.eventText}>
                  <Text style={styles.rowLabelStrong} numberOfLines={1}>
                    {event.title}
                  </Text>
                  {!!event.starts_at && <Text style={styles.muted}>{formatEventTime(event.starts_at)}</Text>}
                </View>
                <View style={styles.going}>
                  <MaterialIcons name="people" size={15} color={COLORS.accent} />
                  <Text style={styles.rowValue}>{event.going}</Text>
                </View>
              </View>
            ))
          )}
        </View>
        <Text style={styles.footnote}>{t("venueProfile.statsHint")}</Text>
      </ScrollView>
    </View>
  );
}

const useStyles = makeStyles((COLORS) => ({
  container: {
    flex: 1,
    backgroundColor: COLORS.background,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 8,
    paddingBottom: 8,
  },
  back: {
    width: 40,
    height: 40,
    alignItems: "center",
    justifyContent: "center",
  },
  title: {
    color: COLORS.text,
    fontSize: 22,
    fontWeight: "700",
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
  content: {
    padding: 16,
    gap: 14,
  },
  tiles: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
  },
  tile: {
    flexGrow: 1,
    flexBasis: "45%",
    padding: 14,
    borderRadius: 8,
    backgroundColor: COLORS.surface,
  },
  tileValue: {
    color: COLORS.text,
    fontSize: 26,
    fontWeight: "700",
    marginTop: 6,
  },
  tileLabel: {
    color: COLORS.textSecondary,
    fontSize: 13,
    fontWeight: "600",
  },
  tileSub: {
    color: COLORS.accent,
    fontSize: 12,
    fontWeight: "700",
    marginTop: 4,
  },
  card: {
    padding: 14,
    borderRadius: 12,
    backgroundColor: COLORS.surface,
  },
  cardTitle: {
    color: COLORS.text,
    fontSize: 16,
    fontWeight: "700",
    marginBottom: 10,
  },
  chart: {
    height: 120,
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 3,
  },
  barSlot: {
    flex: 1,
    height: "100%",
    justifyContent: "flex-end",
  },
  bar: {
    borderRadius: 3,
    backgroundColor: COLORS.accent,
  },
  barEmpty: {
    backgroundColor: COLORS.surfacePressed,
  },
  chartAxis: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginTop: 6,
  },
  axisText: {
    color: COLORS.textSecondary,
    fontSize: 11,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    paddingVertical: 10,
  },
  rowDivider: {
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  rowLabel: {
    color: COLORS.textSecondary,
    fontSize: 14,
  },
  rowLabelStrong: {
    color: COLORS.text,
    fontSize: 14,
    fontWeight: "700",
  },
  rowValue: {
    color: COLORS.text,
    fontSize: 15,
    fontWeight: "700",
  },
  eventText: {
    flex: 1,
  },
  going: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  muted: {
    color: COLORS.textSecondary,
    fontSize: 13,
  },
  footnote: {
    color: COLORS.textSecondary,
    fontSize: 12,
    textAlign: "center",
  },
}));
