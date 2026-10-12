import { Image } from "expo-image";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { makeStyles } from "../lib/theme-context";

/**
 * A post's photos, swiped left and right (like Instagram), with dots and a
 * "2/3" counter when there's more than one. Fills its parent, so the parent
 * sets the shape. Each photo is shown whole; space it doesn't fill shows a
 * blurred, enlarged copy of the same photo.
 *   onPress: tap on a photo (e.g. double-tap to like)
 *   onIndexChange(index): the photo in view
 */
export default function PhotoCarousel({ images, onPress, onIndexChange, accessibilityHint }) {
  const styles = useStyles();
  const [width, setWidth] = useState(0);
  const [index, setIndex] = useState(0);
  const many = images.length > 1;

  const onScroll = (event) => {
    if (!width) return;
    const next = Math.round(event.nativeEvent.contentOffset.x / width);
    if (next !== index) {
      setIndex(next);
      onIndexChange?.(next);
    }
  };

  // The taps are handled inside the scroll view (not around it), so a swipe
  // starting anywhere on the photo moves it
  const page = (uri, i) => (
    <Pressable
      key={`${i}-${uri}`}
      onPress={onPress}
      style={many ? { width, height: "100%" } : StyleSheet.absoluteFill}
      accessibilityHint={accessibilityHint}
    >
      <Image source={{ uri }} style={StyleSheet.absoluteFill} contentFit="cover" blurRadius={40} />
      <View style={styles.dim} />
      <Image source={{ uri }} style={StyleSheet.absoluteFill} contentFit="contain" transition={250} />
    </Pressable>
  );

  return (
    <View style={StyleSheet.absoluteFill} onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
      {many ? (
        <ScrollView
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          onScroll={onScroll}
          scrollEventThrottle={32}
          decelerationRate="fast"
          disableIntervalMomentum
          // Nested in vertical lists: keep the swipe sideways
          directionalLockEnabled
          nestedScrollEnabled
        >
          {images.map(page)}
        </ScrollView>
      ) : (
        page(images[0], 0)
      )}

      {many && (
        <>
          <View style={styles.counter} pointerEvents="none">
            <Text style={styles.counterText}>
              {index + 1}/{images.length}
            </Text>
          </View>
          <View style={styles.dots} pointerEvents="none">
            {images.map((uri, i) => (
              <View key={`${i}-${uri}`} style={[styles.dot, i === index && styles.dotOn]} />
            ))}
          </View>
        </>
      )}
    </View>
  );
}

const useStyles = makeStyles(() => ({
  dim: {
    ...StyleSheet.absoluteFill,
    backgroundColor: "rgba(0, 0, 0, 0.25)",
  },
  counter: {
    position: "absolute",
    top: 12,
    right: 12,
    paddingVertical: 3,
    paddingHorizontal: 9,
    borderRadius: 12,
    backgroundColor: "rgba(0, 0, 0, 0.55)",
  },
  counterText: {
    color: "#FFFFFF",
    fontSize: 12,
    fontWeight: "700",
  },
  dots: {
    position: "absolute",
    bottom: 12,
    alignSelf: "center",
    flexDirection: "row",
    gap: 5,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: "rgba(255, 255, 255, 0.5)",
  },
  dotOn: {
    backgroundColor: "#FFFFFF",
  },
}));
