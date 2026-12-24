import { Ionicons } from "@expo/vector-icons";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useFocusEffect } from "expo-router";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, FlatList, Modal, Platform, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { confirmDestructiveAction, errorText, PostComments, ReportDialog, showActionError } from "@/components/CommunityFeatures";
import { Avatar, PostCard, type PostActions } from "@/components/PostCard";
import { pickPostPhotos, PostComposer } from "@/components/PostComposer";
import ZoomableImage from "@/components/ZoomableImage";
import conferenceConfig from "@/conference.config";
import { useColors } from "@/hooks/useColors";
import { useTabletLayout } from "@/hooks/useTabletLayout";
import { communityImageUrl, sessionRequest, setCommunityProfileName } from "@/services/community";
import { appendPage, MAX_POST_PHOTOS, postKey, replacePost, toggledLike, type FeedPost } from "@/utils/communityFeed";

/** Delete tokens of photos shared from this phone (also by older app versions). */
const PHOTO_TOKENS_KEY = "@photo_delete_tokens";
const PAGE_SIZE = 20;
const NO_PHOTOS: string[] = [];

type FeedPage = { posts: FeedPost[]; nextBefore: string | null };

export function CommunityFeed({ sessionToken, name }: { sessionToken: string | null; name: string }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { contentStyle } = useTabletLayout();
  const [posts, setPosts] = useState<FeedPost[]>([]);
  const [nextBefore, setNextBefore] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const [restricted, setRestricted] = useState(false);
  const [photoTokens, setPhotoTokens] = useState<Record<string, string>>({});
  const [composerVisible, setComposerVisible] = useState(false);
  const [pickedPhotos, setPickedPhotos] = useState<string[]>(NO_PHOTOS);
  const [commentsKey, setCommentsKey] = useState<string | null>(null);
  const [reportPost, setReportPost] = useState<FeedPost | null>(null);
  const [viewer, setViewer] = useState<{ post: FeedPost; index: number } | null>(null);
  const shownCount = useRef(0);
  const request = useRef(0);
  const liking = useRef(new Set<string>());
  const canPost = !!name.trim() && !restricted && !!sessionToken;
  useEffect(() => { shownCount.current = posts.length; }, [posts.length]);

  useEffect(() => {
    AsyncStorage.getItem(PHOTO_TOKENS_KEY)
      .then((stored) => { if (stored) setPhotoTokens(JSON.parse(stored)); })
      .catch(() => { /* unreadable: the session still allows deleting */ });
  }, []);

  const load = useCallback(async () => {
    if (!sessionToken) return;
    const current = ++request.current;
    try {
      setError("");
      // Coming back to the tab reloads as much as was showing, so the list doesn't jump.
      const limit = Math.min(100, Math.max(PAGE_SIZE, shownCount.current));
      const data = await sessionRequest<FeedPage>(`/api/community/feed?limit=${limit}`);
      if (current !== request.current) return;
      setPosts(data.posts ?? []);
      setNextBefore(data.nextBefore ?? null);
    } catch (err) {
      if (current === request.current) setError(errorText(err));
    } finally {
      if (current === request.current) { setLoading(false); setRefreshing(false); }
    }
  }, [sessionToken]);

  const loadMore = async () => {
    if (!nextBefore || loadingMore || refreshing) return;
    const current = request.current;
    setLoadingMore(true);
    try {
      const data = await sessionRequest<FeedPage>(`/api/community/feed?limit=${PAGE_SIZE}&before=${encodeURIComponent(nextBefore)}`);
      // A refresh that happened meanwhile wins.
      if (current !== request.current) return;
      setPosts((shown) => appendPage(shown, data.posts ?? []));
      setNextBefore(data.nextBefore ?? null);
    } catch (err) {
      if (current === request.current) setError(errorText(err));
    } finally { setLoadingMore(false); }
  };

  const syncProfile = useCallback(async () => {
    if (!sessionToken || !name.trim()) return;
    setCommunityProfileName(name);
    try {
      const data = await sessionRequest<{ restricted: boolean }>("/api/community/profile", { method: "POST", body: { name: name.trim() } });
      setRestricted(data.restricted);
    } catch (err) { setError(errorText(err)); }
  }, [sessionToken, name]);
  useFocusEffect(useCallback(() => { void load(); void syncProfile(); }, [load, syncProfile]));

  const refresh = () => { setRefreshing(true); void load(); };

  const openWithPhotos = async () => {
    try {
      const uris = await pickPostPhotos(MAX_POST_PHOTOS);
      if (!uris.length) return;
      setPickedPhotos(uris);
      setComposerVisible(true);
    } catch (err) { showActionError("Could not open your photos", err); }
  };
  const closeComposer = () => { setComposerVisible(false); setPickedPhotos(NO_PHOTOS); };
  const handlePosted = (post: FeedPost, deleteToken?: string) => {
    closeComposer();
    setPosts((current) => appendPage([post], current));
    if (deleteToken) {
      const tokens = { ...photoTokens, [post.id]: deleteToken };
      setPhotoTokens(tokens);
      AsyncStorage.setItem(PHOTO_TOKENS_KEY, JSON.stringify(tokens)).catch(() => {});
    }
  };

  const like = async (post: FeedPost) => {
    const key = postKey(post);
    if (liking.current.has(key)) return;
    liking.current.add(key);
    setPosts((current) => replacePost(current, key, toggledLike));
    try {
      const path = post.type === "photo" ? "/api/photos" : "/api/community/discussions";
      const saved = await sessionRequest<{ likes: number; likedByMe: boolean }>(`${path}/${encodeURIComponent(post.id)}/like`, { method: "POST" });
      setPosts((current) => replacePost(current, key, (item) => ({ ...item, likes: saved.likes, likedByMe: saved.likedByMe })));
    } catch (err) {
      setPosts((current) => replacePost(current, key, (item) => ({ ...item, likes: post.likes, likedByMe: post.likedByMe })));
      showActionError("Like not saved", err);
    } finally { liking.current.delete(key); }
  };

  const remove = (post: FeedPost) => confirmDestructiveAction(
    "Delete post",
    `Delete this post${post.photos.length > 1 ? `, its ${post.photos.length} photos` : post.photos.length ? ", its photo" : ""} and its comments? This cannot be undone.`,
    async () => {
      try {
        if (post.type === "photo") {
          await sessionRequest(`/api/photos/${encodeURIComponent(post.id)}`, { method: "DELETE", body: { deleteToken: photoTokens[post.id] } });
        } else {
          await sessionRequest(`/api/community/discussion/${encodeURIComponent(post.id)}`, { method: "DELETE" });
        }
        setCommentsKey(null);
        setPosts((current) => current.filter((item) => postKey(item) !== postKey(post)));
      } catch (err) { showActionError("Delete failed", err); void load(); }
    },
  );

  const sendReport = async (reason: string) => {
    if (!reportPost) return;
    await sessionRequest("/api/community/reports", { method: "POST", body: { type: reportPost.type, id: reportPost.id, reason } });
  };

  // Stable callbacks so a like re-renders one card, not the whole list.
  const latest = useRef({ like, remove });
  useEffect(() => { latest.current = { like, remove }; });
  const actions = useMemo<PostActions>(() => ({
    onLike: (post) => { void latest.current.like(post); },
    onDelete: (post) => latest.current.remove(post),
    onComment: (post) => setCommentsKey(postKey(post)),
    onReport: setReportPost,
    onOpenPhoto: (post, index) => setViewer({ post, index }),
  }), []);
  const ownedHere = (post: FeedPost) => post.canDelete || (post.type === "photo" && post.id in photoTokens);
  const commentsPost = commentsKey ? posts.find((post) => postKey(post) === commentsKey) : undefined;

  const reportDialog = <ReportDialog visible={!!reportPost} onClose={() => setReportPost(null)} onSubmit={sendReport} />;
  const photoViewer = (
    <Modal visible={!!viewer} animationType="fade" transparent statusBarTranslucent onRequestClose={() => setViewer(null)}>
      <GestureHandlerRootView style={styles.viewer}>
        {viewer && (
          <>
            <ZoomableImage key={viewer.post.photos[viewer.index]} uri={communityImageUrl(viewer.post.photos[viewer.index])} />
            <View style={styles.viewerInfo} pointerEvents="none">
              <Text style={styles.viewerName}>{viewer.post.authorName}</Text>
              <Text style={styles.viewerHint}>{viewer.post.photos.length > 1 ? `Photo ${viewer.index + 1} of ${viewer.post.photos.length} · ` : ""}Pinch to zoom</Text>
            </View>
            {viewer.index > 0 && (
              <Pressable accessibilityRole="button" accessibilityLabel="Previous photo" style={[styles.viewerArrow, { left: 12 }]} onPress={() => setViewer({ ...viewer, index: viewer.index - 1 })}>
                <Ionicons name="chevron-back" size={26} color="#fff" />
              </Pressable>
            )}
            {viewer.index < viewer.post.photos.length - 1 && (
              <Pressable accessibilityRole="button" accessibilityLabel="Next photo" style={[styles.viewerArrow, { right: 12 }]} onPress={() => setViewer({ ...viewer, index: viewer.index + 1 })}>
                <Ionicons name="chevron-forward" size={26} color="#fff" />
              </Pressable>
            )}
            <Pressable accessibilityRole="button" accessibilityLabel="Close photo" style={[styles.viewerClose, { top: Math.max(insets.top, 20) + 6 }]} onPress={() => setViewer(null)}>
              <Ionicons name="close-circle" size={36} color="rgba(255,255,255,0.85)" />
            </Pressable>
          </>
        )}
      </GestureHandlerRootView>
    </Modal>
  );

  return (
    <View style={{ flex: 1 }}>
      <FlatList
        data={posts}
        keyExtractor={postKey}
        renderItem={({ item }) => <PostCard post={item} canDelete={ownedHere(item)} actions={actions} />}
        extraData={photoTokens}
        initialNumToRender={5}
        maxToRenderPerBatch={5}
        windowSize={7}
        removeClippedSubviews={Platform.OS === "android"}
        onEndReached={loadMore}
        onEndReachedThreshold={0.6}
        contentContainerStyle={[{ paddingHorizontal: 12, paddingTop: 12, paddingBottom: insets.bottom + 110 }, contentStyle]}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.primary} />}
        ListHeaderComponent={
          <View>
            {restricted && <Text style={[styles.banner, { color: colors.destructive, backgroundColor: colors.muted }]}>Your community account is restricted. You can read posts but cannot post, like or comment.</Text>}
            {!name.trim() && <Text style={[styles.banner, { color: colors.mutedForeground, backgroundColor: colors.muted }]}>Complete your attendee profile to post or comment.</Text>}
            <View style={[styles.composer, { backgroundColor: colors.card, borderColor: colors.border, opacity: canPost ? 1 : 0.55 }]}>
              <Avatar name={name} />
              <Pressable disabled={!canPost} onPress={() => setComposerVisible(true)} accessibilityRole="button" accessibilityLabel="Write a post" style={[styles.composerField, { backgroundColor: colors.background, borderColor: colors.border }]}>
                <Text numberOfLines={1} style={{ color: colors.mutedForeground, fontSize: 15 }}>What's on your mind?</Text>
              </Pressable>
              <Pressable disabled={!canPost} onPress={openWithPhotos} hitSlop={8} accessibilityRole="button" accessibilityLabel="Share photos" style={styles.composerPhoto}>
                <Ionicons name="images-outline" size={23} color={colors.primary} />
                <Text style={{ color: colors.primary, fontSize: 11, fontWeight: "600" }}>Photo</Text>
              </Pressable>
            </View>
            {!!error && posts.length > 0 && <Text style={[styles.error, { color: colors.destructive }]}>{error}</Text>}
          </View>
        }
        ListEmptyComponent={
          loading && sessionToken ? <ActivityIndicator color={colors.primary} style={{ marginTop: 40 }} />
          : error || !sessionToken ? (
            <View style={styles.empty}>
              <Ionicons name="cloud-offline-outline" size={42} color={colors.mutedForeground} />
              <Text style={[styles.emptyTitle, { color: colors.foreground }]}>Feed unavailable</Text>
              {!!error && <Text style={[styles.emptyText, { color: colors.mutedForeground }]}>{error}</Text>}
              {!!sessionToken && <Pressable onPress={refresh} accessibilityRole="button" style={[styles.retry, { backgroundColor: colors.primary }]}><Text style={styles.retryText}>Try again</Text></Pressable>}
            </View>
          ) : (
            <View style={styles.empty}>
              <Ionicons name="chatbubbles-outline" size={46} color={colors.mutedForeground} />
              <Text style={[styles.emptyTitle, { color: colors.foreground }]}>No posts yet</Text>
              <Text style={[styles.emptyText, { color: colors.mutedForeground }]}>Be the first to share a message or photo from the {conferenceConfig.eventNoun}!</Text>
            </View>
          )
        }
        ListFooterComponent={loadingMore ? <ActivityIndicator color={colors.primary} style={{ marginVertical: 14 }} /> : null}
      />
      <PostComposer visible={composerVisible} initialPhotos={pickedPhotos} name={name} onClose={closeComposer} onPosted={handlePosted} />
      {commentsPost ? (
        <PostComments
          post={commentsPost}
          header={<PostCard post={commentsPost} canDelete={ownedHere(commentsPost)} detail actions={actions} />}
          sessionToken={sessionToken}
          name={name}
          visible
          onClose={() => setCommentsKey(null)}
          onCountChange={(count) => setPosts((current) => replacePost(current, postKey(commentsPost), (item) => ({ ...item, commentCount: count })))}
        >
          {/* iOS shows a second sheet only from inside the open one. */}
          {photoViewer}
          {reportDialog}
        </PostComments>
      ) : <>{photoViewer}{reportDialog}</>}
    </View>
  );
}

const styles = StyleSheet.create({
  composer: { flexDirection: "row", alignItems: "center", gap: 13, borderWidth: 1, borderRadius: 16, padding: 12, marginBottom: 12 },
  composerField: { flex: 1, minHeight: 42, justifyContent: "center", borderWidth: 1, borderRadius: 21, paddingHorizontal: 15 },
  composerPhoto: { alignItems: "center", minWidth: 40 },
  banner: { padding: 11, borderRadius: 10, fontSize: 13, lineHeight: 18, marginBottom: 10 },
  error: { fontSize: 13, lineHeight: 19, marginBottom: 10, marginHorizontal: 4 },
  empty: { alignItems: "center", paddingVertical: 60, paddingHorizontal: 36, gap: 11 },
  emptyTitle: { fontSize: 18, fontWeight: "700" },
  emptyText: { fontSize: 14, lineHeight: 20, textAlign: "center" },
  retry: { borderRadius: 10, paddingHorizontal: 16, paddingVertical: 10 },
  retryText: { color: "#fff", fontSize: 13, fontWeight: "700" },
  viewer: { flex: 1, backgroundColor: "#000", alignItems: "center", justifyContent: "center" },
  viewerInfo: { position: "absolute", bottom: 50, left: 24, right: 24, alignItems: "center", gap: 4 },
  viewerName: { color: "#fff", fontSize: 16, fontWeight: "700" },
  viewerHint: { color: "rgba(255,255,255,0.7)", fontSize: 13 },
  viewerArrow: { position: "absolute", top: "50%", marginTop: -23, width: 46, height: 46, borderRadius: 23, backgroundColor: "rgba(0,0,0,0.5)", alignItems: "center", justifyContent: "center" },
  viewerClose: { position: "absolute", right: 16 },
});
