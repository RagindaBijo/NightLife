import { MaterialCommunityIcons, MaterialIcons } from "@expo/vector-icons";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { api } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { openProfile } from "../lib/openProfile";
import { usePlan } from "../lib/plan";
import { makeStyles, useTheme } from "../lib/theme-context";
import { timeAgo } from "./PostCard";
import ReviewSheet from "./ReviewSheet";

/**
 * The Reviews tab of a venue page: written reviews (newest first, each with
 * the writer's stars) and, for personal accounts, "Write a review" /
 * "Edit your review".
 */
export default function VenueReviews({ venueId, canWrite }) {
  const { colors: COLORS } = useTheme();
  const { t } = useI18n();
  const styles = useStyles();
  const router = useRouter();
  const [reviews, setReviews] = useState(null);
  const [error, setError] = useState(null);
  const [writing, setWriting] = useState(false);
  const plan = usePlan();

  const load = useCallback(
    () =>
      api(`/api/venues/${venueId}/reviews`).then(
        (data) => {
          setReviews(data);
          setError(null);
        },
        (err) => setError(err.status === 0 ? t("common.cantConnect") : t("reviews.loadError")),
      ),
    [venueId, t],
  );

  useEffect(() => {
    load();
  }, [load]);

  if (!reviews) {
    return error ? (
      <View style={[styles.card, styles.centered]}>
        <Text style={styles.message}>{error}</Text>
        <Pressable onPress={load} style={({ pressed }) => [styles.retry, pressed && styles.pressed]}>
          <Text style={styles.retryText}>{t("common.tryAgain")}</Text>
        </Pressable>
      </View>
    ) : (
      <ActivityIndicator color={COLORS.accent} style={styles.loader} />
    );
  }

  const mine = reviews.find((review) => review.is_mine);

  return (
    <View style={styles.wrap}>
      {canWrite && (
        <Pressable
          // Writing reviews is a Plus feature: on Free the button opens the paywall
          onPress={() =>
            plan.features.write_review
              ? setWriting(true)
              : router.push({ pathname: "/paywall", params: { feature: "write_review" } })
          }
          style={({ pressed }) => [styles.writeButton, pressed && styles.pressed]}
          accessibilityRole="button"
        >
          <MaterialIcons
            name={!plan.features.write_review ? "lock" : mine ? "edit" : "rate-review"}
            size={20}
            color={COLORS.accent}
          />
          <Text style={styles.writeText}>{mine ? t("reviews.editYours") : t("reviews.write")}</Text>
          {!plan.features.write_review && (
            <View style={styles.plusBadge}>
              <Text style={styles.plusBadgeText}>Plus</Text>
            </View>
          )}
        </Pressable>
      )}

      {reviews.length === 0 ? (
        <View style={[styles.card, styles.centered]}>
          <MaterialIcons name="rate-review" size={34} color={COLORS.textSecondary} />
          <Text style={styles.emptyTitle}>{t("reviews.empty")}</Text>
          <Text style={styles.message}>{t("reviews.emptyHint")}</Text>
        </View>
      ) : (
        reviews.map((review) => (
          <View key={review.id} style={styles.card}>
            <Pressable
              onPress={() => openProfile(router, { userId: review.user.id, userType: 1, isMine: review.is_mine })}
              style={styles.author}
              accessibilityRole="button"
            >
              {review.user.profile_photo ? (
                <Image source={{ uri: review.user.profile_photo }} style={styles.avatar} contentFit="cover" />
              ) : (
                <View style={[styles.avatar, styles.avatarEmpty]}>
                  <MaterialIcons name="person" size={20} color={COLORS.textSecondary} />
                </View>
              )}
              <View style={styles.authorText}>
                <Text style={styles.name} numberOfLines={1}>
                  {review.user.first_name || review.user.username}
                </Text>
                <View style={styles.metaRow}>
                  {!!review.rating && (
                    <View style={styles.stars}>
                      {[1, 2, 3, 4, 5].map((star) => (
                        <MaterialCommunityIcons
                          key={star}
                          name="fire"
                          size={14}
                          color={review.rating >= star ? COLORS.accentPink : COLORS.placeholder}
                        />
                      ))}
                    </View>
                  )}
                  <Text style={styles.date}>{timeAgo(review.update_date || review.create_date)}</Text>
                </View>
              </View>
            </Pressable>
            <Text style={styles.body}>{review.body}</Text>
          </View>
        ))
      )}

      {canWrite && writing && (
        <ReviewSheet
          visible
          venueId={venueId}
          initialText={mine?.body ?? ""}
          onClose={() => setWriting(false)}
          onSaved={load}
        />
      )}
    </View>
  );
}

const useStyles = makeStyles((COLORS) => ({
  wrap: {
    gap: 10,
    marginTop: 12,
  },
  loader: {
    marginTop: 24,
  },
  writeButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    minHeight: 46,
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: COLORS.accent,
    borderStyle: "dashed",
    backgroundColor: COLORS.accentSoft,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  writeText: {
    color: COLORS.accent,
    fontSize: 15,
    fontWeight: "700",
  },
  plusBadge: {
    paddingVertical: 2,
    paddingHorizontal: 7,
    borderRadius: 8,
    backgroundColor: COLORS.accent,
  },
  plusBadgeText: {
    color: COLORS.onAccent,
    fontSize: 11,
    fontWeight: "700",
  },
  card: {
    padding: 14,
    borderRadius: 12,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  centered: {
    alignItems: "center",
  },
  author: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  avatar: {
    width: 38,
    height: 38,
    borderRadius: 19,
  },
  avatarEmpty: {
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: COLORS.surfacePressed,
  },
  authorText: {
    flex: 1,
  },
  name: {
    color: COLORS.text,
    fontSize: 15,
    fontWeight: "700",
  },
  metaRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginTop: 2,
  },
  stars: {
    flexDirection: "row",
  },
  date: {
    color: COLORS.textSecondary,
    fontSize: 12,
  },
  body: {
    color: COLORS.text,
    fontSize: 14,
    lineHeight: 21,
    marginTop: 10,
  },
  emptyTitle: {
    color: COLORS.text,
    fontSize: 16,
    fontWeight: "700",
    marginTop: 10,
  },
  message: {
    color: COLORS.textSecondary,
    fontSize: 14,
    lineHeight: 20,
    textAlign: "center",
    marginTop: 6,
  },
  retry: {
    marginTop: 12,
    paddingVertical: 8,
    paddingHorizontal: 16,
    borderRadius: 10,
    backgroundColor: COLORS.surfacePressed,
  },
  retryText: {
    color: COLORS.text,
    fontWeight: "600",
  },
  pressed: {
    opacity: 0.7,
  },
}));
