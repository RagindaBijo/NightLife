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
import FavoriteStar from "../../../../components/FavoriteStar";
import ListFilterSheet, { FilterButton, activeFilterCount } from "../../../../components/ListFilters";
import { api, getSession } from "../../../../lib/api";
import { formatOpenHours } from "../../../../lib/format";
import { favorites } from "../../../../lib/toggles";
import { venueTypeIcon, venueTypeLabel } from "../../../../lib/venueTypes";
import { useI18n } from "../../../../lib/i18n";
import { makeStyles, useTheme } from "../../../../lib/theme-context";
import SkeletonList from "../../../../components/SkeletonList";
import { withTap } from "../../../../lib/haptics";

// Venues are filtered by their type and their rating (not by music)
const NO_FILTERS = { venueTypes: [], minRating: 0 };

const VenueCard = memo(function VenueCard({ venue, showFavorite, onPress }) {
  const { colors: COLORS } = useTheme();
  const { t } = useI18n();
  const styles = useStyles();
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.card, pressed && styles.cardPressed]}
      accessibilityRole="button"
      accessibilityLabel={venue.title}
    >
      {/* Photo tile: rating and save button on it */}
      <View style={styles.imageWrapper}>
        {venue.image ? (
          <Image source={{ uri: venue.image }} style={styles.image} contentFit="cover" transition={250} />
        ) : (
          <View style={[styles.image, styles.imagePlaceholder]}>
            <MaterialIcons name="storefront" size={40} color={COLORS.textSecondary} />
          </View>
        )}
        {/* Boosted today by a Venue Pro (listed first) */}
        {venue.boosted && (
          <View style={[styles.trendingBadge, { backgroundColor: COLORS.accent }]}>
            <MaterialCommunityIcons name="trending-up" size={14} color={COLORS.onAccent} />
            <Text style={styles.trendingText}>{t("venuePro.trending")}</Text>
          </View>
        )}
        {venue.ratingCount > 0 && (
          <View style={styles.ratingBadge}>
            <MaterialCommunityIcons name="fire" size={15} color={COLORS.accentPink} />
            <Text style={styles.ratingText}>{venue.ratingAvg}</Text>
            <Text style={styles.ratingCount}>({venue.ratingCount})</Text>
          </View>
        )}
        {showFavorite && (
          <View style={styles.favoriteButton}>
            <FavoriteStar venueId={venue.id} style={styles.favoriteTouch} />
          </View>
        )}
      </View>

      {/* What it is, where, when it's open */}
      <View style={styles.info}>
        <Text style={styles.title} numberOfLines={1}>
          {venue.title}
        </Text>
        {venue.types.length > 0 && (
          <View style={styles.typeRow}>
            <MaterialCommunityIcons name={venueTypeIcon(venue.types[0])} size={14} color={COLORS.accent} />
            <Text style={styles.typeText} numberOfLines={1}>
              {venue.types.map(venueTypeLabel).join(" · ")}
            </Text>
          </View>
        )}
        <Text style={styles.meta} numberOfLines={1}>
          {venue.address}
        </Text>
        <Text style={styles.meta} numberOfLines={1}>
          {venue.openHours}
        </Text>
      </View>
    </Pressable>
  );
});

export default function Venues() {
  const { colors: COLORS } = useTheme();
  const { t } = useI18n();
  const styles = useStyles();
  const router = useRouter();
  const [venues, setVenues] = useState(null);
  const [error, setError] = useState(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [userType, setUserType] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const [filters, setFilters] = useState(NO_FILTERS);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filterCount = activeFilterCount(filters);

  const fetchVenues = useCallback(
    () =>
      Promise.all([getSession(), api("/api/venues")]).then(
        ([session, data]) => {
          favorites.seed(data, "is_favorite");
          setUserType(session?.userType ?? null);
          setVenues(
            data.map((venue, index) => ({
              id: venue.id.toString(),
              title: venue.title || t("venue.numbered", { number: index + 1 }),
              address: venue.address || t("venue.noAddress"),
              openHours: formatOpenHours(venue.open_hours) || t("venue.defaultHours"),
              image: venue.photo_ids[0] || null,
              types: venue.types ?? [],
              ratingAvg: venue.rating_avg ?? null,
              ratingCount: venue.rating_count ?? 0,
              boosted: !!venue.boosted,
            })),
          );
          setError(null);
        },
        (err) => {
          console.error("Error fetching venues:", err.message);
          setError(
            err.status === 0
              ? t("common.cantConnect")
              : t("home.venuesLoadError"),
          );
        },
      ),
    [t],
  );

  useEffect(() => {
    fetchVenues();
  }, [fetchVenues]);

  const onRefresh = async () => {
    setRefreshing(true);
    await fetchVenues();
    setRefreshing(false);
  };

  // Search by name, then the filters: venue type and minimum rating
  const filteredVenues = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!venues) return [];
    return venues.filter(
      (venue) =>
        (!query || venue.title.toLowerCase().includes(query)) &&
        (filters.venueTypes.length === 0 || venue.types.some((type) => filters.venueTypes.includes(type))) &&
        (filters.minRating === 0 || venue.ratingAvg >= filters.minRating),
    );
  }, [venues, searchQuery, filters]);
  const narrowed = !!searchQuery || filterCount > 0;

  const renderVenue = useCallback(
    ({ item }) => (
      <VenueCard
        venue={item}
        showFavorite={userType === "1"}
        onPress={() => router.push(`/protected/home/venueId/${item.id}`)}
      />
    ),
    [userType, router],
  );

  const renderEmpty = () => {
    if (!venues && error) {
      return (
        <View style={styles.message}>
          <MaterialIcons name="cloud-off" size={44} color={COLORS.textSecondary} />
          <Text style={styles.messageText}>{error}</Text>
          <Pressable
            onPress={fetchVenues}
            style={({ pressed }) => [styles.retryButton, pressed && styles.pressed]}
          >
            <Text style={styles.retryButtonText}>{t("common.tryAgain")}</Text>
          </Pressable>
        </View>
      );
    }
    if (!venues) {
      return (
        <View style={styles.message}>
          <SkeletonList kind="card" />
        </View>
      );
    }
    return (
      <View style={styles.message}>
        <MaterialIcons
          name={narrowed ? "search-off" : "storefront"}
          size={44}
          color={COLORS.textSecondary}
        />
        <Text style={styles.messageTitle}>
          {narrowed ? t("home.noVenuesMatch") : t("home.noVenues")}
        </Text>
        <Text style={styles.messageText}>
          {filterCount > 0 ? t("filters.tryFewer") : searchQuery ? t("home.tryDifferentName") : t("home.noVenuesHint")}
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
            placeholder={t("home.searchVenues")}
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
        data={filteredVenues}
        keyExtractor={(venue) => venue.id}
        renderItem={renderVenue}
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
        value={filters}
        onChange={setFilters}
        onReset={() => setFilters(NO_FILTERS)}
        onClose={() => setFiltersOpen(false)}
        resultLabel={t("map.showVenues", { count: filteredVenues.length })}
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
    aspectRatio: 3 / 2,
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
  trendingBadge: {
    position: "absolute",
    top: 10,
    left: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingVertical: 4,
    paddingHorizontal: 9,
    borderRadius: 8,
  },
  trendingText: {
    color: COLORS.onAccent,
    fontSize: 12,
    fontWeight: "700",
  },
  ratingBadge: {
    position: "absolute",
    left: 10,
    bottom: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    paddingVertical: 4,
    paddingHorizontal: 9,
    borderRadius: 8,
    backgroundColor: "#FFFFFF",
  },
  ratingText: {
    color: "#1C1A1F",
    fontSize: 13,
    fontWeight: "700",
  },
  ratingCount: {
    color: "#6E6C76",
    fontSize: 12,
    fontWeight: "600",
  },
  favoriteButton: {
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
  favoriteTouch: {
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
  typeRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  typeText: {
    flexShrink: 1,
    color: COLORS.accent,
    fontSize: 13,
    fontWeight: "700",
  },
  meta: {
    color: COLORS.textSecondary,
    fontSize: 13,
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
