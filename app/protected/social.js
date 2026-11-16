import { MaterialIcons } from "@expo/vector-icons";
import { useNavigation, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Animated,
  Pressable,
  RefreshControl,
  Text,
  TextInput,
  View,
} from "react-native";
import OptionsSheet from "../../components/OptionsSheet";
import PostCard from "../../components/PostCard";
import ReportSheet from "../../components/ReportSheet";
import { api } from "../../lib/api";
import UserSearchResults from "../../components/UserSearchResults";
import { openProfile } from "../../lib/openProfile";
import { usePostFeed } from "../../lib/usePostFeed";
import { useI18n } from "../../lib/i18n";
import { useNotificationCount } from "../../lib/notifications";
import { makeStyles, useTheme } from "../../lib/theme-context";
import SkeletonList from "../../components/SkeletonList";
import { withTap } from "../../lib/haptics";

export default function Social() {
  const { colors: COLORS } = useTheme();
  const { t } = useI18n();
  const styles = useStyles();
  const navigation = useNavigation();
  const router = useRouter();
  const { posts, error, isMine, refreshing, refresh, reload, loadMore, loadingMore, toggleLike, confirmDelete } =
    usePostFeed();
  const [optionsPost, setOptionsPost] = useState(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [reportTarget, setReportTarget] = useState(null);
  const searching = searchQuery.trim().length > 0;
  const notificationCount = useNotificationCount();
  // Top bar (title, bell, Post, search): slides away while scrolling down and
  // comes back on any scroll up, like Instagram. Measured once, then the feed
  // scrolls underneath it.
  const [barHeight, setBarHeight] = useState(0);
  const [scrollY] = useState(() => new Animated.Value(0));
  const barOffset = useMemo(() => {
    const range = Math.max(barHeight, 1);
    // Pulling down past the top (refresh, bounce) doesn't count as scrolling up
    const scrolled = scrollY.interpolate({
      inputRange: [0, 1],
      outputRange: [0, 1],
      extrapolateLeft: "clamp",
    });
    const hidden = Animated.diffClamp(scrolled, 0, range).interpolate({
      inputRange: [0, range],
      outputRange: [0, -barHeight],
      extrapolate: "clamp",
    });
    // iOS: while pulling to refresh, the bar moves down with the posts, so the
    // spinner shows above it (Android's spinner is placed below the bar instead)
    const pulled = scrollY.interpolate({
      inputRange: [-1, 0],
      outputRange: [1, 0],
      extrapolateRight: "clamp",
    });
    return Animated.add(hidden, pulled);
  }, [scrollY, barHeight]);

  // The feed is shown again (after loading or searching): it starts at the top,
  // so the bar must too
  const showingFeed = !!posts && !searching;
  useEffect(() => {
    if (showingFeed) scrollY.setValue(0);
  }, [showingFeed, scrollY]);

  useEffect(() => {
    navigation.setOptions({ headerShown: false });
  }, [navigation]);

  const openCreatePost = () => router.push("/protected/profile-folder/create-post");

  // Tap a post's author: their profile (or a venue's page, or your own profile)
  const openAuthor = useCallback(
    (post) =>
      openProfile(router, { userId: post.user_id, userType: post.user_type, isMine: isMine(post) }),
    [router, isMine],
  );

  const renderPost = useCallback(
    ({ item }) => (
      <PostCard
        post={item}
        onToggleLike={toggleLike}
        onOptions={setOptionsPost}
        onAuthorPress={openAuthor}
      />
    ),
    [toggleLike, openAuthor],
  );

  // Block a post's author: their posts disappear from your feed
  const blockAuthor = (post) => {
    const name = post.username || t("social.thisUser");
    Alert.alert(t("block.confirmTitle", { name }), t("block.confirmMessage"), [
      { text: t("common.cancel"), style: "cancel" },
      {
        text: t("block.block"),
        style: "destructive",
        onPress: async () => {
          try {
            await api(`/api/users/${post.user_id}/block`, { method: "PUT" });
            reload();
          } catch (err) {
            Alert.alert(t("block.error"), err.message);
          }
        },
      },
    ]);
  };

  // ⋯ menu: delete your own post, or report / block someone else's
  const postOptions = !optionsPost
    ? []
    : isMine(optionsPost)
      ? [
          {
            label: t("post.deletePost"),
            icon: "delete-outline",
            destructive: true,
            onPress: () => confirmDelete(optionsPost),
          },
        ]
      : [
          {
            label: t("report.reportPost"),
            icon: "flag",
            onPress: () => setReportTarget({ type: "post", id: optionsPost.id }),
          },
          {
            label: t("block.blockName", { name: optionsPost.username || t("social.thisUser") }),
            icon: "block",
            destructive: true,
            onPress: () => blockAuthor(optionsPost),
          },
        ];

  const searchBar = (
    <View style={styles.searchBar}>
      <MaterialIcons name="search" size={22} color={COLORS.textSecondary} />
      <TextInput
        style={styles.searchInput}
        value={searchQuery}
        onChangeText={setSearchQuery}
        placeholder={t("social.searchPlaceholder")}
        placeholderTextColor={COLORS.placeholder}
        selectionColor={COLORS.accent}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="search"
      />
      {searching && (
        <Pressable
          onPress={() => setSearchQuery("")}
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel={t("common.clearSearch")}
        >
          <MaterialIcons name="cancel" size={20} color={COLORS.textSecondary} />
        </Pressable>
      )}
    </View>
  );

  const header = (
    <View style={styles.header}>
      <View style={styles.headerText}>
        <Text style={styles.title}>{t("social.title")}</Text>
      </View>
      {/* Notifications: follow requests, new followers, likes */}
      <Pressable
        onPress={() => router.push("/notifications")}
        hitSlop={8}
        style={({ pressed }) => [styles.bell, pressed && styles.pressed]}
        accessibilityRole="button"
        accessibilityLabel={t("notifications.title")}
      >
        <MaterialIcons name="notifications-none" size={26} color={COLORS.text} />
        {notificationCount > 0 && (
          <View style={styles.bellBadge}>
            <Text style={styles.bellBadgeText}>{notificationCount > 99 ? "99+" : notificationCount}</Text>
          </View>
        )}
      </Pressable>
      {/* People and venues can both post */}
      <Pressable
        onPress={openCreatePost}
        style={({ pressed }) => pressed && styles.pressed}
        accessibilityRole="button"
        accessibilityLabel={t("social.createPost")}
      >
        <View style={[styles.createButton, { backgroundColor: COLORS.accent }]}>
          <MaterialIcons name="add" size={20} color={COLORS.onImage} />
          <Text style={styles.createText}>{t("social.post")}</Text>
        </View>
      </Pressable>
    </View>
  );

  // While searching, people results replace the feed
  if (searching) {
    return (
      <View style={styles.container}>
        {header}
        {searchBar}
        <UserSearchResults
          query={searchQuery}
          onSelect={(person) => openProfile(router, { userId: person.id, userType: 1 })}
        />
      </View>
    );
  }

  if (!posts) {
    return (
      <View style={styles.container}>
        {header}
        {searchBar}
        <View style={styles.centered}>
          {error ? (
            <>
              <MaterialIcons name="cloud-off" size={48} color={COLORS.textSecondary} />
              <Text style={styles.message}>{error}</Text>
              <Pressable
                onPress={reload}
                style={({ pressed }) => [styles.retryButton, pressed && styles.pressed]}
              >
                <Text style={styles.retryText}>{t("common.tryAgain")}</Text>
              </Pressable>
            </>
          ) : (
            <SkeletonList kind="post" />
          )}
        </View>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      {barHeight > 0 && (
        <Animated.FlatList
          data={posts}
          keyExtractor={(post) => String(post.id)}
          renderItem={renderPost}
          // The posts start below the bar
          contentContainerStyle={[
            posts.length === 0 ? styles.emptyContainer : styles.list,
            { paddingTop: barHeight + styles.list.paddingTop },
          ]}
          onScroll={Animated.event([{ nativeEvent: { contentOffset: { y: scrollY } } }], {
            useNativeDriver: true,
          })}
          scrollEventThrottle={16}
          ItemSeparatorComponent={() => <View style={styles.separator} />}
          showsVerticalScrollIndicator={false}
          // 10 posts at a time: the next ones load before you reach the end
          onEndReached={loadMore}
          onEndReachedThreshold={1.5}
          ListFooterComponent={
            loadingMore ? <ActivityIndicator color={COLORS.accent} style={styles.loadingMore} /> : null
          }
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={withTap(refresh)}
              tintColor={COLORS.accent}
              colors={[COLORS.accent]}
              progressViewOffset={barHeight}
            />
          }
          ListEmptyComponent={
            <View style={styles.centered}>
              <View style={styles.emptyIcon}>
                <MaterialIcons name="photo-camera" size={34} color={COLORS.accent} />
              </View>
              <Text style={styles.emptyTitle}>{t("social.noPosts")}</Text>
              <Text style={styles.message}>{t("social.noPostsHint")}</Text>
              <Pressable
                onPress={openCreatePost}
                style={({ pressed }) => [styles.retryButton, pressed && styles.pressed]}
              >
                <Text style={styles.retryText}>{t("social.createAPost")}</Text>
              </Pressable>
            </View>
          }
        />
      )}

      <Animated.View
        style={[styles.bar, { transform: [{ translateY: barOffset }] }]}
        onLayout={(event) => setBarHeight(Math.round(event.nativeEvent.layout.height))}
      >
        {header}
        {searchBar}
      </Animated.View>

      <OptionsSheet
        visible={!!optionsPost}
        title={optionsPost && isMine(optionsPost) ? t("post.yourPost") : undefined}
        onClose={() => setOptionsPost(null)}
        options={postOptions}
      />
      <ReportSheet target={reportTarget} onClose={() => setReportTarget(null)} />
    </View>
  );
}

const useStyles = makeStyles((COLORS) => ({
  container: {
    flex: 1,
    overflow: "hidden", // the top bar slides out of sight, not over the status bar
    backgroundColor: COLORS.background,
  },
  bar: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    backgroundColor: COLORS.background,
  },
  pressed: {
    opacity: 0.7,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 12,
  },
  headerText: {
    flex: 1,
  },
  title: {
    color: COLORS.text,
    fontSize: 28,
    fontWeight: "700",
    letterSpacing: 0.2,
  },
  searchBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginHorizontal: 16,
    marginBottom: 12,
    paddingHorizontal: 12,
    height: 44,
    borderRadius: 8,
    backgroundColor: COLORS.surface,
  },
  searchInput: {
    flex: 1,
    height: "100%",
    color: COLORS.text,
    fontSize: 15,
  },
  bell: {
    width: 40,
    height: 40,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 6,
  },
  bellBadge: {
    position: "absolute",
    top: 2,
    right: 0,
    minWidth: 18,
    height: 18,
    paddingHorizontal: 4,
    borderRadius: 9,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: COLORS.accent,
    borderWidth: 2,
    borderColor: COLORS.background,
  },
  bellBadgeText: {
    color: COLORS.onAccent,
    fontSize: 10,
    fontWeight: "700",
  },
  createButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    borderRadius: 10,
    paddingVertical: 8,
    paddingLeft: 10,
    paddingRight: 14,
  },
  createText: {
    color: COLORS.onImage,
    fontSize: 14,
    fontWeight: "700",
  },
  list: {
    paddingTop: 4,
    paddingBottom: 24,
  },
  loadingMore: {
    paddingVertical: 20,
  },
  separator: {
    height: 14,
  },
  emptyContainer: {
    flexGrow: 1,
  },
  centered: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 32,
  },
  emptyIcon: {
    // Just the icon: no circle behind it
    alignItems: "center",
    justifyContent: "center",
  },
  emptyTitle: {
    color: COLORS.text,
    fontSize: 20,
    fontWeight: "700",
    marginTop: 16,
  },
  message: {
    color: COLORS.textSecondary,
    fontSize: 14,
    textAlign: "center",
    lineHeight: 20,
    marginTop: 8,
  },
  retryButton: {
    marginTop: 16,
    backgroundColor: COLORS.surface,
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 20,
  },
  retryText: {
    color: COLORS.text,
    fontSize: 14,
    fontWeight: "600",
  },
}));
