import { useEffect, useState } from "react";
import { Animated, StyleSheet, View } from "react-native";
import { makeStyles } from "../lib/theme-context";

// How many placeholder items each kind shows (enough to fill a screen)
const COUNT = { post: 2, card: 3, row: 8, profile: 1, page: 1, discover: 1, stats: 1 };
const GRID_TILES = 9;
const STAT_TILES = 4;

/**
 * Grey placeholder shapes in the layout of what's loading, softly pulsing,
 * shown instead of a spinner while a screen loads for the first time. Fills its
 * parent from the top.
 *   kind: "post" (Social feed) | "card" (venue / event cards) | "row" (chats, notifications)
 *         | "profile" (profiles) | "page" (venue / event page) | "discover" (Discover card)
 *         | "stats" (venue stats)
 */
export default function SkeletonList({ kind = "row" }) {
  const styles = useStyles();
  const [pulse] = useState(() => new Animated.Value(0.5));

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 700, useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0.5, duration: 700, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [pulse]);

  const items = Array.from({ length: COUNT[kind] }, (_, i) => i);

  return (
    <Animated.View
      style={[StyleSheet.absoluteFill, styles.container, { opacity: pulse }]}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {items.map((i) =>
        kind === "profile" ? (
          <View key={i}>
            <View style={styles.profileHead}>
              <View style={styles.profileAvatar} />
              <View style={styles.profileStats}>
                <View style={styles.profileStat} />
                <View style={styles.profileStat} />
                <View style={styles.profileStat} />
              </View>
            </View>
            <View style={styles.padded}>
              <View style={[styles.line, styles.lineShort]} />
              <View style={[styles.line, styles.lineLong]} />
            </View>
            <View style={styles.grid}>
              {Array.from({ length: GRID_TILES }, (_, tile) => (
                <View key={tile} style={styles.gridTile} />
              ))}
            </View>
          </View>
        ) : kind === "page" ? (
          <View key={i}>
            <View style={styles.pageImage} />
            <View style={styles.padded}>
              <View style={[styles.line, styles.lineTitle]} />
              <View style={[styles.line, styles.lineShort]} />
              <View style={[styles.line, styles.lineLong]} />
              <View style={[styles.line, styles.lineLong]} />
            </View>
          </View>
        ) : kind === "discover" ? (
          <View key={i} style={styles.padded}>
            <View style={styles.discoverCard} />
          </View>
        ) : kind === "stats" ? (
          <View key={i} style={styles.padded}>
            <View style={styles.statGrid}>
              {Array.from({ length: STAT_TILES }, (_, tile) => (
                <View key={tile} style={styles.statTile} />
              ))}
            </View>
            <View style={styles.chart} />
          </View>
        ) : kind === "post" ? (
          <View key={i} style={styles.post}>
            <View style={styles.postHeader}>
              <View style={styles.avatar} />
              <View style={[styles.line, styles.lineShort]} />
            </View>
            <View style={styles.postImage} />
            <View style={[styles.line, styles.lineLong]} />
            <View style={[styles.line, styles.lineShort]} />
          </View>
        ) : kind === "card" ? (
          <View key={i} style={styles.card}>
            <View style={styles.cardImage} />
            <View style={[styles.line, styles.lineLong]} />
            <View style={[styles.line, styles.lineShort]} />
          </View>
        ) : (
          <View key={i} style={styles.row}>
            <View style={styles.rowAvatar} />
            <View style={styles.rowText}>
              <View style={[styles.line, styles.lineLong]} />
              <View style={[styles.line, styles.lineShort]} />
            </View>
          </View>
        ),
      )}
    </Animated.View>
  );
}

const useStyles = makeStyles((COLORS) => ({
  container: {
    overflow: "hidden",
    paddingTop: 8,
  },
  line: {
    height: 12,
    borderRadius: 4,
    backgroundColor: COLORS.surfacePressed,
    marginTop: 8,
  },
  lineLong: {
    width: "70%",
  },
  lineShort: {
    width: "40%",
  },

  // Social feed
  post: {
    marginBottom: 24,
  },
  postHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 16,
    marginBottom: 10,
  },
  avatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: COLORS.surfacePressed,
  },
  postImage: {
    width: "100%",
    aspectRatio: 4 / 5,
    backgroundColor: COLORS.surface,
  },

  // Venue / event cards
  card: {
    paddingHorizontal: 16,
    marginBottom: 20,
  },
  cardImage: {
    width: "100%",
    aspectRatio: 3 / 2,
    borderRadius: 12,
    backgroundColor: COLORS.surface,
  },

  padded: {
    paddingHorizontal: 16,
  },
  lineTitle: {
    width: "60%",
    height: 20,
    marginTop: 16,
  },

  // Profiles: photo and counts, name and bio, photo grid
  profileHead: {
    flexDirection: "row",
    alignItems: "center",
    gap: 20,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  profileAvatar: {
    width: 86,
    height: 86,
    borderRadius: 43,
    backgroundColor: COLORS.surfacePressed,
  },
  profileStats: {
    flex: 1,
    flexDirection: "row",
    justifyContent: "space-around",
  },
  profileStat: {
    width: 44,
    height: 32,
    borderRadius: 4,
    backgroundColor: COLORS.surfacePressed,
  },
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 2,
    marginTop: 20,
  },
  gridTile: {
    width: "32.9%",
    aspectRatio: 1,
    backgroundColor: COLORS.surface,
  },

  // Venue / event page: big photo on top, then text
  pageImage: {
    width: "100%",
    aspectRatio: 16 / 10,
    backgroundColor: COLORS.surface,
  },

  // Discover: one big person card
  discoverCard: {
    width: "100%",
    aspectRatio: 3 / 4,
    borderRadius: 12,
    backgroundColor: COLORS.surface,
  },

  // Venue stats: number tiles, then the chart
  statGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
  },
  statTile: {
    width: "48%",
    height: 76,
    borderRadius: 12,
    backgroundColor: COLORS.surface,
  },
  chart: {
    height: 180,
    borderRadius: 12,
    marginTop: 16,
    backgroundColor: COLORS.surface,
  },

  // Chats, notifications
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  rowAvatar: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: COLORS.surfacePressed,
  },
  rowText: {
    flex: 1,
  },
}));
