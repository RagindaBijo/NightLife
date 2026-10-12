import { MaterialCommunityIcons, MaterialIcons } from "@expo/vector-icons";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { formatEventTime } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import { musicIcon, musicLabel, placeIcon, placeLabel } from "../../lib/preferences";
import { makeStyles, useTheme } from "../../lib/theme-context";

const DETAILS_MAX = 0.36; // the opened details take at most this share of the card
const CHIP_GAP = 6;

/**
 * One line of chips: as many as fit the width, then a "+N" chip for the rest
 * (never a second line). Chips are measured invisibly first, so the count fits
 * every screen size and language.
 *   onHidden(n): how many are behind "+N"
 */
function OneLineChips({ items, renderChip, renderMore, onHidden }) {
  const styles = useStyles();
  const [rowWidth, setRowWidth] = useState(0);
  const [widths, setWidths] = useState({}); // item → chip width
  const [moreWidth, setMoreWidth] = useState(0);
  const measured = rowWidth > 0 && moreWidth > 0 && items.every((key) => widths[key] != null);

  let count = items.length;
  if (measured) {
    let used = 0;
    count = 0;
    for (let i = 0; i < items.length; i++) {
      const width = widths[items[i]] + (i > 0 ? CHIP_GAP : 0);
      // Leave room for "+N" unless this is the last chip
      const reserve = i < items.length - 1 ? CHIP_GAP + moreWidth : 0;
      if (used + width + reserve > rowWidth) break;
      used += width;
      count = i + 1;
    }
    count = Math.max(1, count); // at least one (it shortens with "…" if needed)
  }
  const hidden = measured ? items.length - count : 0;

  useEffect(() => {
    onHidden?.(hidden);
  }, [hidden, onHidden]);

  return (
    <View style={styles.oneLine} onLayout={(e) => setRowWidth(e.nativeEvent.layout.width)}>
      {/* Invisible copy, only for measuring */}
      <View style={styles.measure} pointerEvents="none">
        {items.map((key) => (
          <View
            key={key}
            onLayout={(e) => {
              const width = e.nativeEvent.layout.width;
              setWidths((prev) => (prev[key] === width ? prev : { ...prev, [key]: width }));
            }}
          >
            {renderChip(key)}
          </View>
        ))}
        <View onLayout={(e) => setMoreWidth(e.nativeEvent.layout.width)}>{renderMore(items.length)}</View>
      </View>
      <View style={[styles.chipsLine, !measured && styles.hidden]}>
        {items.slice(0, count).map((key) => (
          <View key={key} style={styles.chipSlot}>
            {renderChip(key)}
          </View>
        ))}
        {hidden > 0 && renderMore(hidden)}
      </View>
    </View>
  );
}

/**
 * A person in Discover. The photo fills the whole card top to bottom (a wider
 * photo loses a little at the sides, never leaves a gap). Name and taste match
 * sit at the top; plans and taste sit at the bottom as a short see-through
 * preview (whole items only) with "See more", which opens everything
 * (scrolling on its own) and turns into "Show less".
 * Tap the right / left half of the photo to flip through photos.
 */
export default function VibeCard({ person }) {
  const { colors: COLORS } = useTheme();
  const { t } = useI18n();
  const styles = useStyles();
  const [photoIndex, setPhotoIndex] = useState(0);
  const [card, setCard] = useState({ width: 0, height: 0 });
  const [expanded, setExpanded] = useState(false); // details opened with "See more"
  // Chips that didn't fit on the folded one-line rows (they're behind "+N")
  const [hiddenMusic, setHiddenMusic] = useState(0);
  const [hiddenPlaces, setHiddenPlaces] = useState(0);
  const photos = [person.profile_photo, ...(person.photos ?? [])].filter(Boolean);
  const photo = photos[photoIndex];

  const tapPhoto = (event) => {
    if (photos.length < 2) return;
    const next = event.nativeEvent.locationX > card.width / 2;
    setPhotoIndex((i) => (next ? Math.min(i + 1, photos.length - 1) : Math.max(i - 1, 0)));
  };

  // Shared tastes first, highlighted
  const sortShared = (list, shared) => [...list].sort((a, b) => shared.includes(b) - shared.includes(a));
  const music = sortShared(person.music ?? [], person.shared_music ?? []);
  const places = sortShared(person.venue_types ?? [], person.shared_venue_types ?? []);
  const event = person.shared_events?.[0];

  // Folded: one plan row and the first few chips per group, all shown whole
  const plans = [
    event && { key: "event", icon: "event-available", text: t("discover.bothGoing", { title: event.title, when: formatEventTime(event.starts_at) }) },
    person.shared_venues?.length > 0 && {
      key: "venues",
      icon: "place",
      text: t("discover.bothLike", { venues: person.shared_venues.map((v) => v.title).join(", ") }),
    },
  ].filter(Boolean);
  const hasMore = plans.length > 1 || hiddenMusic > 0 || hiddenPlaces > 0;
  const shownPlans = expanded ? plans : plans.slice(0, 1);

  const chip = (key, shared, icon, label) => {
    const isShared = shared?.includes(key);
    return (
      <View style={[styles.chip, isShared && styles.chipShared]}>
        <MaterialCommunityIcons name={icon(key)} size={13} color="#FFFFFF" />
        <Text style={styles.chipText} numberOfLines={1}>
          {label(key)}
        </Text>
      </View>
    );
  };
  const moreChip = (count) => (
    <View style={styles.chip}>
      <Text style={styles.chipText}>+{count}</Text>
    </View>
  );

  // Folded: one line, as many chips as fit, then "+N". Opened: all of them.
  const chips = (list, shared, icon, label, onHidden) =>
    expanded ? (
      <View style={styles.chips}>
        {list.map((key) => (
          <View key={key}>{chip(key, shared, icon, label)}</View>
        ))}
      </View>
    ) : (
      <OneLineChips
        items={list}
        renderChip={(key) => chip(key, shared, icon, label)}
        renderMore={moreChip}
        onHidden={onHidden}
      />
    );

  // Plans and taste (a short preview, or everything after "See more")
  const details = (
    <>
      {shownPlans.map((plan) => (
        <View key={plan.key} style={styles.infoRow}>
          <MaterialIcons name={plan.icon} size={16} color={COLORS.accentPink} />
          <Text style={styles.infoText} numberOfLines={expanded ? 3 : 1}>
            {plan.text}
          </Text>
        </View>
      ))}

      {music.length > 0 && (
        <View style={styles.group}>
          <View style={styles.groupHeader}>
            <MaterialCommunityIcons name="music-note" size={14} color={COLORS.accent} />
            <Text style={styles.groupLabel}>{t("discover.music")}</Text>
          </View>
          {chips(music, person.shared_music, musicIcon, musicLabel, setHiddenMusic)}
        </View>
      )}
      {places.length > 0 && (
        <View style={styles.group}>
          <View style={styles.groupHeader}>
            <MaterialCommunityIcons name="map-marker-outline" size={14} color={COLORS.accent} />
            <Text style={styles.groupLabel}>{t("discover.places")}</Text>
          </View>
          {chips(places, person.shared_venue_types, placeIcon, placeLabel, setHiddenPlaces)}
        </View>
      )}
    </>
  );

  return (
    <View
      style={styles.card}
      onLayout={(e) => setCard({ width: e.nativeEvent.layout.width, height: e.nativeEvent.layout.height })}
    >
      {/* Photo: fills the whole card (the sides of a wider photo are trimmed) */}
      <Pressable
        onPress={tapPhoto}
        style={StyleSheet.absoluteFill}
        accessibilityRole="imagebutton"
        accessibilityLabel={t("discover.photosHint")}
      >
        {photo ? (
          <Image source={{ uri: photo }} style={StyleSheet.absoluteFill} contentFit="cover" transition={150} />
        ) : (
          <View style={[StyleSheet.absoluteFill, styles.noPhoto]}>
            <MaterialIcons name="person" size={80} color={COLORS.textSecondary} />
          </View>
        )}
      </Pressable>

      {/* Darkening so the text stays readable: top for the name, bottom for the details */}
      <LinearGradient
        colors={["rgba(0,0,0,0.55)", "transparent", "transparent", "rgba(0,0,0,0.9)"]}
        locations={[0, 0.2, 0.5, 1]}
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
      />

      {photos.length > 1 && (
        <View style={styles.dots} pointerEvents="none">
          {photos.map((uri, i) => (
            <View key={`${uri}-${i}`} style={[styles.dot, i === photoIndex && styles.dotActive]} />
          ))}
        </View>
      )}

      {/* Top row: who they are, and how much of your music and places you share */}
      <View style={styles.topRow} pointerEvents="none">
        <View style={styles.identity}>
          <Text style={styles.name} numberOfLines={1}>
            {person.first_name || person.username}
            {person.age ? <Text style={styles.age}>{`, ${person.age}`}</Text> : null}
          </Text>
          <Text style={styles.username} numberOfLines={1}>
            @{person.username}
          </Text>
        </View>
        <View style={styles.match}>
          <MaterialCommunityIcons name="account-heart-outline" size={15} color="#FFFFFF" />
          <Text style={styles.matchText}>{t("discover.tasteMatch", { percent: person.vibe ?? 0 })}</Text>
        </View>
      </View>

      {/* See-through details at the bottom: a short preview with "See more";
          opened, everything shows (scrolling on its own) with "Show less" */}
      <View style={styles.overlay}>
        {expanded ? (
          <ScrollView
            style={{ maxHeight: card.height * DETAILS_MAX }}
            contentContainerStyle={styles.details}
            showsVerticalScrollIndicator={false}
            nestedScrollEnabled
          >
            {details}
          </ScrollView>
        ) : (
          <View style={styles.details} pointerEvents="none">
            {details}
          </View>
        )}
        {hasMore && (
          <Pressable
            onPress={() => setExpanded((open) => !open)}
            hitSlop={8}
            style={({ pressed }) => [styles.seeMore, pressed && styles.pressed]}
            accessibilityRole="button"
            accessibilityState={{ expanded }}
          >
            <Text style={styles.seeMoreText}>{expanded ? t("discover.showLess") : t("discover.seeMore")}</Text>
            <MaterialIcons name={expanded ? "expand-less" : "expand-more"} size={18} color="#FFFFFF" />
          </Pressable>
        )}
      </View>
    </View>
  );
}

const useStyles = makeStyles((COLORS) => ({
  card: {
    flex: 1,
    borderRadius: 26,
    backgroundColor: "#111014",
    overflow: "hidden",
  },
  noPhoto: {
    alignItems: "center",
    justifyContent: "center",
  },
  dots: {
    position: "absolute",
    top: 10,
    left: 14,
    right: 14,
    flexDirection: "row",
    gap: 4,
  },
  dot: {
    flex: 1,
    height: 3,
    borderRadius: 2,
    backgroundColor: "rgba(255,255,255,0.35)",
  },
  dotActive: {
    backgroundColor: "#FFFFFF",
  },
  topRow: {
    position: "absolute",
    top: 22,
    left: 14,
    right: 14,
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
  },
  identity: {
    flex: 1,
  },
  name: {
    color: "#FFFFFF",
    fontSize: 19,
    fontWeight: "900",
    textShadowColor: "rgba(0,0,0,0.6)",
    textShadowRadius: 6,
  },
  age: {
    fontWeight: "500",
  },
  username: {
    color: "rgba(255,255,255,0.85)",
    fontSize: 12,
    textShadowColor: "rgba(0,0,0,0.6)",
    textShadowRadius: 4,
  },
  match: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 15,
    borderWidth: 1.5,
    borderColor: COLORS.accentPink,
    backgroundColor: "rgba(17, 16, 20, 0.7)",
  },
  matchText: {
    color: "#FFFFFF",
    fontSize: 12,
    fontWeight: "800",
  },
  overlay: {
    position: "absolute",
    left: 16,
    right: 16,
    bottom: 14,
  },
  details: {
    gap: 8,
  },
  seeMore: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    gap: 2,
    marginTop: 6,
    paddingVertical: 4,
    paddingLeft: 10,
    paddingRight: 6,
    borderRadius: 12,
    backgroundColor: "rgba(255,255,255,0.16)",
  },
  seeMoreText: {
    color: "#FFFFFF",
    fontSize: 12,
    fontWeight: "700",
  },
  pressed: {
    opacity: 0.7,
  },
  infoRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    alignSelf: "flex-start",
    maxWidth: "100%",
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 12,
    backgroundColor: "rgba(0,0,0,0.45)",
  },
  infoText: {
    flexShrink: 1,
    color: "#FFFFFF",
    fontSize: 12,
    fontWeight: "600",
  },
  group: {
    gap: 5,
  },
  groupHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  groupLabel: {
    color: "rgba(255,255,255,0.75)",
    fontSize: 12,
    fontWeight: "800",
    letterSpacing: 0.4,
  },
  chips: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: CHIP_GAP,
  },
  // One-line rows (folded card)
  oneLine: {
    overflow: "hidden",
  },
  measure: {
    position: "absolute",
    top: 0,
    left: 0,
    width: 2000, // wide enough that nothing gets squeezed while measuring
    flexDirection: "row",
    alignItems: "flex-start",
    opacity: 0,
  },
  chipsLine: {
    flexDirection: "row",
    flexWrap: "nowrap",
    gap: CHIP_GAP,
  },
  chipSlot: {
    flexShrink: 1,
  },
  hidden: {
    opacity: 0,
  },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingVertical: 4,
    paddingHorizontal: 10,
    borderRadius: 14,
    backgroundColor: "rgba(255,255,255,0.16)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.22)",
  },
  chipShared: {
    backgroundColor: COLORS.accent,
    borderColor: COLORS.accent,
  },
  chipText: {
    flexShrink: 1,
    color: "#FFFFFF",
    fontSize: 12,
    fontWeight: "600",
  },
}));
