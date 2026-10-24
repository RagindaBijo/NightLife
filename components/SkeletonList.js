import { useEffect, useState } from "react";
import { Animated, StyleSheet, View } from "react-native";
import { makeStyles } from "../lib/theme-context";

// How many placeholder items each kind shows (enough to fill a screen)
const COUNT = { post: 2, card: 3, row: 8 };

/**
 * Grey placeholder shapes in the layout of what's loading, softly pulsing,
 * shown instead of a spinner while a list loads for the first time. Fills its
 * parent from the top.
 *   kind: "post" (Social feed) | "card" (venue / event cards) | "row" (chats, notifications)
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
        kind === "post" ? (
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
