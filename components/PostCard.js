import { MaterialIcons } from "@expo/vector-icons";
import { Image } from "expo-image";
import { memo, useRef, useState } from "react";
import { Animated, Pressable, StyleSheet, Text, View } from "react-native";
import { translate, useI18n } from "../lib/i18n";
import { postRatio } from "../lib/postShape";
import PhotoCarousel from "./PhotoCarousel";
import { makeStyles, useTheme } from "../lib/theme-context";
import { tap } from "../lib/haptics";

const DOUBLE_TAP_MS = 280;

/**
 * Parses API dates. DB defaults look like "2025-09-05 12:00:00" (UTC, no
 * zone), which some JS engines can't parse – turn them into ISO first.
 */
function parseDate(value) {
  if (!value) return null;
  const hasZone = /[zZ]$|[+-]\d\d:?\d\d$/.test(value);
  const date = new Date(hasZone ? value : `${value.replace(" ", "T")}Z`);
  return isNaN(date.getTime()) ? null : date;
}

export function timeAgo(value) {
  const date = parseDate(value);
  if (!date) return "";
  const seconds = Math.max(0, (Date.now() - date.getTime()) / 1000);
  if (seconds < 60) return translate("time.now");
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return translate("time.minutes", { count: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return translate("time.hours", { count: hours });
  const days = Math.floor(hours / 24);
  if (days < 7) return translate("time.days", { count: days });
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return date.toLocaleDateString(translate("format.locale"), {
    day: "numeric",
    month: "short",
    ...(sameYear ? {} : { year: "numeric" }),
  });
}

/**
 * A post: author, photo (double-tap to like), like button, caption.
 * Pass onOptions to show the ⋯ menu (e.g. for the author's own posts) and
 * onAuthorPress to make the author tappable (opens their profile).
 */
const PostCard = memo(function PostCard({ post, onToggleLike, onOptions, onAuthorPress }) {
  const { colors: COLORS } = useTheme();
  const { t } = useI18n();
  const styles = useStyles();
  const lastTap = useRef(0);
  // All the post's photos (older answers only have post_image)
  const images = post.post_images?.length ? post.post_images : post.post_image ? [post.post_image] : [];
  const [burst] = useState(() => new Animated.Value(0));
  const [likeScale] = useState(() => new Animated.Value(1));
  // Venues post under their venue name, shown in a different colour
  const byVenue = String(post.user_type) === "2";
  const name = byVenue ? post.venue_name || translate("venue.fallbackTitle") : post.username;

  const popLike = () => {
    tap();
    likeScale.setValue(0.8);
    Animated.spring(likeScale, {
      toValue: 1,
      useNativeDriver: true,
      speed: 30,
      bounciness: 12,
    }).start();
  };

  const showBurst = () => {
    burst.setValue(0);
    Animated.sequence([
      Animated.spring(burst, { toValue: 1, useNativeDriver: true, speed: 18, bounciness: 10 }),
      Animated.timing(burst, { toValue: 0, duration: 250, delay: 350, useNativeDriver: true }),
    ]).start();
  };

  // Double-tap the photo to like (never unlikes, like Instagram)
  const handleImagePress = () => {
    const now = Date.now();
    if (now - lastTap.current < DOUBLE_TAP_MS) {
      lastTap.current = 0;
      showBurst();
      if (!post.isLiked) {
        popLike();
        onToggleLike(post);
      }
    } else {
      lastTap.current = now;
    }
  };

  // People without a username can't post, and the feed skips them too; just in case
  if (!name) return null;

  return (
    <View style={styles.post}>
      {/* Author */}
      <View style={styles.header}>
        <Pressable
          onPress={onAuthorPress ? () => onAuthorPress(post) : undefined}
          disabled={!onAuthorPress}
          style={({ pressed }) => [styles.authorPress, pressed && styles.authorPressed]}
          accessibilityRole={onAuthorPress ? "button" : undefined}
          accessibilityLabel={onAuthorPress ? t("post.openProfile", { name }) : undefined}
        >
          <View style={[styles.avatarRing, { backgroundColor: COLORS.accent }]}>
            {post.user_image ? (
              <Image source={{ uri: post.user_image }} style={styles.avatar} contentFit="cover" />
            ) : (
              // No photo yet: a plain icon (venues without a cover get a storefront)
              <View style={[styles.avatar, styles.avatarEmpty]}>
                <MaterialIcons
                  name={String(post.user_type) === "2" ? "storefront" : "person"}
                  size={16}
                  color={COLORS.textSecondary}
                />
              </View>
            )}
          </View>
          <Text style={[styles.username, byVenue && styles.usernameVenue]} numberOfLines={1}>
            {name}
          </Text>
        </Pressable>
        {onOptions && (
          <Pressable
            onPress={() => onOptions(post)}
            hitSlop={10}
            style={styles.optionsButton}
            accessibilityRole="button"
            accessibilityLabel={t("post.options")}
          >
            <MaterialIcons name="more-horiz" size={24} color={COLORS.text} />
          </Pressable>
        )}
      </View>

      {/* Photos: edge to edge, in the post's own shape; swipe for more */}
      <View style={[styles.imageWrap, { aspectRatio: postRatio(post.photo_ratio) }]}>
        {images.length > 0 ? (
          <PhotoCarousel images={images} onPress={handleImagePress} accessibilityHint={t("post.doubleTapHint")} />
        ) : (
          <View style={[styles.image, styles.imagePlaceholder]}>
            <MaterialIcons name="image" size={40} color={COLORS.textSecondary} />
          </View>
        )}
        {/* Where it was taken, as a frosted tag on the photo */}
        {!!post.location_tag && (
          <View style={[styles.placeTag, images.length > 1 && styles.placeTagShort]} pointerEvents="none">
            <MaterialIcons name="place" size={14} color="#FFFFFF" />
            <Text style={styles.placeTagText} numberOfLines={1}>
              {post.location_tag}
            </Text>
          </View>
        )}
        <Animated.View
          pointerEvents="none"
          style={[
            styles.burst,
            {
              opacity: burst,
              transform: [{ scale: burst.interpolate({ inputRange: [0, 1], outputRange: [0.4, 1] }) }],
            },
          ]}
        >
          <MaterialIcons name="favorite" size={104} color="#FFFFFF" style={styles.burstShadow} />
        </Animated.View>
      </View>

      {/* Like, caption, time */}
      <View style={styles.footer}>
        <Pressable
          onPress={() => {
            popLike();
            onToggleLike(post);
          }}
          hitSlop={10}
          style={styles.likeRow}
          accessibilityRole="button"
          accessibilityLabel={`${post.isLiked ? t("post.unlike") : t("post.like")}, ${t("post.likeCount", { count: post.likes })}`}
        >
          <Animated.View style={{ transform: [{ scale: likeScale }] }}>
            <MaterialIcons
              name={post.isLiked ? "favorite" : "favorite-border"}
              size={27}
              color={post.isLiked ? COLORS.like : COLORS.text}
            />
          </Animated.View>
          <Text style={styles.likeCount}>{t("post.likeCount", { count: post.likes })}</Text>
        </Pressable>
        {!!post.caption && (
          <Text style={styles.caption}>
            <Text style={styles.captionUser}>{name}</Text> {post.caption}
          </Text>
        )}
        <Text style={styles.time}>{timeAgo(post.date)}</Text>
      </View>
    </View>
  );
});

export default PostCard;

const useStyles = makeStyles((COLORS) => ({
  // No box around the post: the photo runs edge to edge, like the big feed apps
  post: {
    paddingBottom: 6,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  authorPress: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  authorPressed: {
    opacity: 0.6,
  },
  avatarRing: {
    width: 36,
    height: 36,
    borderRadius: 18,
    padding: 2,
  },
  avatar: {
    flex: 1,
    borderRadius: 16,
    borderWidth: 2,
    borderColor: COLORS.background,
    backgroundColor: COLORS.surfacePressed,
  },
  avatarEmpty: {
    alignItems: "center",
    justifyContent: "center",
  },
  username: {
    flexShrink: 1,
    color: COLORS.text,
    fontSize: 15,
    fontWeight: "700",
  },
  usernameVenue: {
    color: COLORS.accentPink,
  },
  optionsButton: {
    marginLeft: 8,
  },
  // The post's shape (4:5 up to 1.91:1, set inline); full screen width
  imageWrap: {
    width: "100%",
    backgroundColor: COLORS.surfacePressed,
  },
  image: {
    ...StyleSheet.absoluteFill,
  },
  imagePlaceholder: {
    alignItems: "center",
    justifyContent: "center",
  },
  // Leaves room for the photo dots in the middle
  placeTagShort: {
    maxWidth: "38%",
  },
  placeTag: {
    position: "absolute",
    left: 12,
    bottom: 12,
    maxWidth: "75%",
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingVertical: 5,
    paddingLeft: 8,
    paddingRight: 11,
    borderRadius: 8,
    backgroundColor: "rgba(17, 16, 20, 0.55)",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(255, 255, 255, 0.25)",
  },
  placeTagText: {
    flexShrink: 1,
    color: "#FFFFFF",
    fontSize: 12,
    fontWeight: "700",
  },
  burst: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "center",
  },
  burstShadow: {
    textShadowColor: "rgba(0, 0, 0, 0.35)",
    textShadowRadius: 12,
  },
  footer: {
    paddingHorizontal: 14,
    paddingTop: 10,
    gap: 6,
  },
  likeRow: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  likeCount: {
    color: COLORS.text,
    fontSize: 14,
    fontWeight: "700",
  },
  caption: {
    color: COLORS.text,
    fontSize: 14,
    lineHeight: 20,
  },
  captionUser: {
    fontWeight: "700",
  },
  time: {
    color: COLORS.textSecondary,
    fontSize: 12,
  },
}));
