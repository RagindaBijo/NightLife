import { MaterialCommunityIcons, MaterialIcons } from "@expo/vector-icons";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import { memo, useCallback, useEffect, useMemo, useState } from "react";
import {
  FlatList,
  Pressable,
  RefreshControl,
  Text,
  TextInput,
  View,
} from "react-native";
import InterestCheck from "../../../../components/InterestCheck";
import ListFilterSheet, { FilterButton, activeFilterCount } from "../../../../components/ListFilters";
import { api, getSession } from "../../../../lib/api";
import { eventStart, formatEventTime, parseEventTime } from "../../../../lib/format";
import { musicIcon, musicLabel } from "../../../../lib/preferences";
import { interests } from "../../../../lib/toggles";
import { useI18n } from "../../../../lib/i18n";
import { usePlan } from "../../../../lib/plan";
import { makeStyles, useTheme } from "../../../../lib/theme-context";
import SkeletonList from "../../../../components/SkeletonList";
import { withTap } from "../../../../lib/haptics";

const CARD_TAGS = 2; // music styles shown on each card
// Events are filtered by their music, and (Plus) "tonight only"
const NO_FILTERS = { tonight: false, music: [] };

/** End of "tonight": 6 AM tomorrow (or 6 AM today if it's past midnight already). */
function tonightEnd() {
  const end = new Date();
  if (end.getHours() >= 6) end.setDate(end.getDate() + 1);
  end.setHours(6, 0, 0, 0);
  return end;
}

const EventCard = memo(function EventCard({ event, showInterest, onPress }) {
  const { colors: COLORS } = useTheme();
  const styles = useStyles();
  const { t } = useI18n();
  const when = parseEventTime(event.time);

  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.card, pressed && styles.cardPressed]}
      accessibilityRole="button"
      accessibilityLabel={event.title}
    >
      <View style={styles.imageWrapper}>
        {event.image ? (
          <Image source={{ uri: event.image }} style={styles.image} contentFit="cover" transition={250} />
        ) : (
          <View style={[styles.image, styles.imagePlaceholder]}>
            <MaterialIcons name="event" size={40} color={COLORS.textSecondary} />
          </View>
        )}
        {when && (
          <View style={styles.dateBadge}>
            <Text style={styles.dateMonth}>{when.month}</Text>
            <Text style={styles.dateDay}>{when.day}</Text>
          </View>
        )}
        {showInterest && (
          <View style={styles.interestButton}>
            <InterestCheck
              eventId={event.id}
              size={24}
              activeColor={COLORS.accent}
              inactiveColor={COLORS.onImage}
              style={styles.interestTouch}
            />
          </View>
        )}
      </View>

      {/* What, where and when; then the music and who's going */}
      <View style={styles.info}>
        <Text style={styles.title} numberOfLines={2}>
          {event.title}
        </Text>
        <Text style={styles.meta} numberOfLines={1}>
          {event.venueName} · {formatEventTime(event.time)}
        </Text>
        {(event.music.length > 0 || event.goingCount > 0) && (
          <View style={styles.extraRow}>
            {event.music.length > 0 && (
              <View style={styles.musicRow}>
                <MaterialCommunityIcons name={musicIcon(event.music[0])} size={14} color={COLORS.accent} />
                <Text style={styles.musicText} numberOfLines={1}>
                  {event.music.slice(0, CARD_TAGS).map(musicLabel).join(" · ")}
                </Text>
              </View>
            )}
            {event.goingCount > 0 && (
              <View style={styles.goingRow}>
                <MaterialIcons name="people" size={14} color={COLORS.textSecondary} />
                <Text style={styles.goingText}>{t("event.goingCount", { count: event.goingCount })}</Text>
              </View>
            )}
          </View>
        )}
      </View>
    </Pressable>
  );
});

export default function Events() {
  const { colors: COLORS } = useTheme();
  const { t } = useI18n();
  const styles = useStyles();
  const router = useRouter();
  const [events, setEvents] = useState(null);
  const [error, setError] = useState(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [userType, setUserType] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const [filters, setFilters] = useState(NO_FILTERS);
  const plan = usePlan();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filterCount = activeFilterCount(filters);

  const fetchEvents = useCallback(
    () =>
      Promise.all([getSession(), api("/api/events")])
        .then(async ([session, data]) => {
          // Look each venue up once, even if several events share it
          const venueNames = new Map();
          const venueName = (venueId) => {
            if (!venueId) return Promise.resolve(t("event.unknownVenue"));
            if (!venueNames.has(venueId)) {
              venueNames.set(
                venueId,
                api(`/api/venue/${venueId}`)
                  .then((venue) => venue.title || t("event.unknownVenue"))
                  .catch((err) => {
                    console.warn(`Error fetching venue ${venueId}:`, err.message);
                    return t("event.unknownVenue");
                  }),
              );
            }
            return venueNames.get(venueId);
          };

          const list = await Promise.all(
            data.map(async (event, index) => ({
              id: event.id.toString(),
              title: event.title || t("event.numbered", { number: index + 1 }),
              venueName: await venueName(event.venue_id),
              time: eventStart(event) || t("event.noTime"),
              image: event.photo_id || null,
              goingCount: event.going_count ?? 0,
              music: event.music ?? [],
            })),
          );

          interests.seed(data, "is_interested");
          setUserType(session?.userType ?? null);
          setEvents(list);
          setError(null);
        })
        .catch((err) => {
          console.error("Error fetching events:", err.message);
          setError(
            err.status === 0
              ? t("common.cantConnect")
              : t("home.eventsLoadError"),
          );
        }),
    [t],
  );

  useEffect(() => {
    fetchEvents();
  }, [fetchEvents]);

  const onRefresh = async () => {
    setRefreshing(true);
    await fetchEvents();
    setRefreshing(false);
  };

  // Search by name, then the filters: tonight only (Plus), music
  const filteredEvents = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!events) return [];
    const end = tonightEnd().getTime();
    return events.filter(
      (event) =>
        (!query || event.title.toLowerCase().includes(query)) &&
        (!filters.tonight || new Date(event.time).getTime() < end) &&
        (filters.music.length === 0 || event.music.some((genre) => filters.music.includes(genre))),
    );
  }, [events, searchQuery, filters]);
  const narrowed = !!searchQuery || filterCount > 0;

  const renderEvent = useCallback(
    ({ item }) => (
      <EventCard
        event={item}
        showInterest={userType === "1"}
        onPress={() => router.push(`/protected/home/eventId/${item.id}`)}
      />
    ),
    [userType, router],
  );

  const renderEmpty = () => {
    if (!events && error) {
      return (
        <View style={styles.message}>
          <MaterialIcons name="cloud-off" size={44} color={COLORS.textSecondary} />
          <Text style={styles.messageText}>{error}</Text>
          <Pressable
            onPress={fetchEvents}
            style={({ pressed }) => [styles.retryButton, pressed && styles.pressed]}
          >
            <Text style={styles.retryButtonText}>{t("common.tryAgain")}</Text>
          </Pressable>
        </View>
      );
    }
    if (!events) {
      return (
        <View style={styles.message}>
          <SkeletonList kind="card" />
        </View>
      );
    }
    return (
      <View style={styles.message}>
        <MaterialIcons
          name={narrowed ? "search-off" : "event"}
          size={44}
          color={COLORS.textSecondary}
        />
        <Text style={styles.messageTitle}>
          {narrowed ? t("home.noEventsMatch") : t("home.noEvents")}
        </Text>
        <Text style={styles.messageText}>
          {filterCount > 0 ? t("filters.tryFewer") : searchQuery ? t("home.tryDifferentName") : t("home.noEventsHint")}
        </Text>
      </View>
    );
  };

  return (
    <View style={styles.container}>
      <View style={styles.searchRow}>
        <View style={styles.searchContainer}>
          <MaterialIcons name="search" size={22} color={COLORS.textSecondary} />
          <TextInput
            style={styles.searchInput}
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder={t("home.searchEvents")}
            placeholderTextColor={COLORS.placeholder}
            selectionColor={COLORS.accent}
            autoCorrect={false}
            returnKeyType="search"
          />
          {!!searchQuery && (
            <Pressable onPress={() => setSearchQuery("")} hitSlop={10} accessibilityLabel={t("common.clearSearch")}>
              <MaterialIcons name="cancel" size={20} color={COLORS.textSecondary} />
            </Pressable>
          )}
        </View>
        <FilterButton count={filterCount} onPress={() => setFiltersOpen(true)} />
      </View>
      <FlatList
        data={filteredEvents}
        keyExtractor={(event) => event.id}
        renderItem={renderEvent}
        contentContainerStyle={styles.list}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        showsVerticalScrollIndicator={false}
        ListEmptyComponent={renderEmpty}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={withTap(onRefresh)}
            tintColor={COLORS.accent}
            colors={[COLORS.accent]}
          />
        }
      />

      <ListFilterSheet
        visible={filtersOpen}
        // Plus is for people: venue accounts don't get the "Tonight" row
        value={userType === "2" ? { music: filters.music } : filters}
        onChange={(next) => setFilters((prev) => ({ ...prev, ...next }))}
        onReset={() => setFilters(NO_FILTERS)}
        onClose={() => setFiltersOpen(false)}
        resultLabel={t("filters.showEvents", { count: filteredEvents.length })}
        // "Tonight only" is a Plus filter: on Free it opens the paywall
        tonightLocked={!plan.features.events_tonight}
        onLocked={() => {
          setFiltersOpen(false);
          setTimeout(() => router.push({ pathname: "/paywall", params: { feature: "events_tonight" } }), 350);
        }}
      />
    </View>
  );
}

const useStyles = makeStyles((COLORS) => ({
  container: {
    flex: 1,
    backgroundColor: COLORS.background,
  },
  pressed: {
    opacity: 0.6,
  },

  // Search + filter button
  searchRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginHorizontal: 12,
    marginTop: 10,
    marginBottom: 4,
  },
  searchContainer: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: COLORS.surface,
    borderRadius: 8,
    paddingHorizontal: 12,
  },
  searchInput: {
    flex: 1,
    color: COLORS.text,
    fontSize: 16,
    paddingVertical: 11,
  },

  // List
  list: {
    flexGrow: 1,
    padding: 14,
    gap: 18,
  },

  // Card: no box — a rounded photo tile with the text right under it
  card: {
    marginBottom: 6,
  },
  cardPressed: {
    opacity: 0.85,
  },
  imageWrapper: {
    width: "100%",
    aspectRatio: 5 / 3,
    borderRadius: 12,
    overflow: "hidden",
    backgroundColor: COLORS.surfacePressed,
  },
  image: {
    width: "100%",
    height: "100%",
  },
  imagePlaceholder: {
    alignItems: "center",
    justifyContent: "center",
  },
  // Calendar-style date tile
  dateBadge: {
    position: "absolute",
    top: 10,
    left: 10,
    minWidth: 48,
    paddingTop: 5,
    paddingBottom: 6,
    paddingHorizontal: 8,
    borderRadius: 8,
    backgroundColor: "#FFFFFF",
    alignItems: "center",
  },
  dateMonth: {
    color: COLORS.accentPink,
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.8,
  },
  dateDay: {
    color: "#1C1A1F",
    fontSize: 20,
    fontWeight: "700",
    lineHeight: 22,
  },
  interestButton: {
    position: "absolute",
    top: 10,
    right: 10,
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: "rgba(0, 0, 0, 0.4)",
    alignItems: "center",
    justifyContent: "center",
  },
  interestTouch: {
    width: 40,
    height: 40,
    alignItems: "center",
    justifyContent: "center",
  },
  info: {
    paddingHorizontal: 2,
    paddingTop: 10,
    gap: 3,
  },
  title: {
    color: COLORS.text,
    fontSize: 17,
    fontWeight: "700",
  },
  meta: {
    color: COLORS.textSecondary,
    fontSize: 13,
  },
  extraRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    marginTop: 1,
  },
  musicRow: {
    flexShrink: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  musicText: {
    flexShrink: 1,
    color: COLORS.accent,
    fontSize: 13,
    fontWeight: "700",
  },
  goingRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  goingText: {
    color: COLORS.textSecondary,
    fontSize: 13,
    fontWeight: "600",
  },

  // Empty / loading / error
  message: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 60,
    paddingHorizontal: 32,
  },
  messageTitle: {
    color: COLORS.text,
    fontSize: 18,
    fontWeight: "700",
    marginTop: 14,
  },
  messageText: {
    color: COLORS.textSecondary,
    fontSize: 14,
    textAlign: "center",
    marginTop: 6,
  },
  retryButton: {
    marginTop: 16,
    backgroundColor: COLORS.surface,
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 20,
  },
  retryButtonText: {
    color: COLORS.text,
    fontSize: 14,
    fontWeight: "600",
  },
}));
