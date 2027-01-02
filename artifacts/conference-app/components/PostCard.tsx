import { Ionicons } from "@expo/vector-icons";
import { Image as ExpoImage } from "expo-image";
import React, { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { PollCard } from "@/components/PollCard";
import { useColors } from "@/hooks/useColors";
import { communityImageUrl } from "@/services/community";
import { countLabel, initials, isLongMessage, photoGrid, shownBody, timeAgo, type FeedPost } from "@/utils/communityFeed";

const LIKE_RED = "#ef4444";
// Not downward: just below are the Like and Comment buttons.
const SUMMARY_HIT_SLOP = { top: 10, bottom: 0, left: 10, right: 10 };

export function Avatar({ name }: { name: string }) {
  const colors = useColors();
  return (
    <View style={[styles.avatar, { backgroundColor: `${colors.primary}1f` }]} accessible={false}>
      <Text style={[styles.avatarText, { color: colors.primary }]}>{initials(name)}</Text>
    </View>
  );
}

function PhotoGrid({ post, onOpen }: { post: FeedPost; onOpen: (index: number) => void }) {
  const colors = useColors();
  const { rows, more } = photoGrid(post.photos.length);
  if (!rows.length) return null;
  return (
    <View style={styles.grid}>
      {rows.map((row) => (
        <View key={row[0]} style={styles.gridRow}>
          {row.map((index) => (
            <Pressable
              key={post.photos[index]}
              onPress={() => onOpen(index)}
              accessibilityRole="imagebutton"
              accessibilityLabel={`Photo ${index + 1} of ${post.photos.length} by ${post.authorName}`}
              style={[styles.tile, { aspectRatio: row.length > 1 ? 1 : post.photos.length === 1 ? 4 / 3 : 2, backgroundColor: colors.muted }]}
            >
              {/* expo-image: caches to memory+disk and downsamples to the tile size. */}
              <ExpoImage source={{ uri: communityImageUrl(post.photos[index]) }} style={StyleSheet.absoluteFill} contentFit="cover" cachePolicy="memory-disk" recyclingKey={post.photos[index]} transition={120} />
              {more > 0 && index === 3 && <View style={styles.more}><Text style={styles.moreText}>+{more}</Text></View>}
            </Pressable>
          ))}
        </View>
      ))}
    </View>
  );
}

export interface PostActions {
  /** Only toggles your own like. */
  onLike: (post: FeedPost) => void;
  onShowLikes: (post: FeedPost) => void;
  onComment: (post: FeedPost) => void;
  onReport: (post: FeedPost) => void;
  onDelete: (post: FeedPost) => void;
  onOpenPhoto: (post: FeedPost, index: number) => void;
  onVote: (post: FeedPost, optionId: number) => Promise<void>;
  onClosePoll: (post: FeedPost) => void;
}

/** One feed post. With `detail` (top of the comments screen) the whole message shows and there is no Comment button. */
export const PostCard = React.memo(function PostCard({
  post, canDelete, detail = false, actions,
}: { post: FeedPost; canDelete: boolean; detail?: boolean; actions: PostActions }) {
  const colors = useColors();
  const [expanded, setExpanded] = useState(false);
  const body = shownBody(post);
  const shorten = !detail && !expanded && isLongMessage(body);
  const likeColor = post.likedByMe ? LIKE_RED : colors.mutedForeground;
  return (
    <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
      <View style={styles.top}>
        <Avatar name={post.authorName} />
        <View style={{ flex: 1 }}>
          <Text style={[styles.author, { color: colors.foreground }]}>{post.authorName}</Text>
          <Text style={[styles.time, { color: colors.mutedForeground }]}>{timeAgo(post.createdAt)}</Text>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel="Report post" hitSlop={8} onPress={() => actions.onReport(post)}>
          <Ionicons name="flag-outline" size={19} color={colors.mutedForeground} />
        </Pressable>
        {canDelete && (
          <Pressable accessibilityRole="button" accessibilityLabel="Delete post" hitSlop={8} onPress={() => actions.onDelete(post)}>
            <Ionicons name="trash-outline" size={19} color={colors.mutedForeground} />
          </Pressable>
        )}
      </View>
      {!!(post.title || body) && (
        <View style={styles.text}>
          {!!post.title && <Text style={[styles.title, { color: colors.foreground }]}>{post.title}</Text>}
          {!!body && <Text style={[styles.body, { color: colors.foreground }]} numberOfLines={shorten ? 6 : undefined}>{body}</Text>}
          {shorten && (
            <Pressable onPress={() => setExpanded(true)} hitSlop={6} accessibilityRole="button">
              <Text style={{ color: colors.primary, fontWeight: "600", fontSize: 14 }}>See more</Text>
            </Pressable>
          )}
        </View>
      )}
      {!!post.poll && <PollCard poll={post.poll} onVote={(optionId) => actions.onVote(post, optionId)} onClose={() => actions.onClosePoll(post)} />}
      <PhotoGrid post={post} onOpen={(index) => actions.onOpenPhoto(post, index)} />
      {(post.likes > 0 || post.commentCount > 0) && (
        <View style={styles.summary}>
          {post.likes > 0 && (
            <Pressable onPress={() => actions.onShowLikes(post)} hitSlop={SUMMARY_HIT_SLOP} accessibilityRole="button" accessibilityLabel={`${countLabel(post.likes, "like")}. See who liked this`} style={styles.summaryItem}>
              <Ionicons name="heart" size={15} color={LIKE_RED} />
              <Text style={[styles.summaryText, { color: colors.mutedForeground }]}>{countLabel(post.likes, "like")}</Text>
            </Pressable>
          )}
          {post.commentCount > 0 && (
            <Pressable disabled={detail} onPress={() => actions.onComment(post)} hitSlop={SUMMARY_HIT_SLOP} accessibilityRole={detail ? "text" : "button"} style={[styles.summaryItem, { marginLeft: "auto" }]}>
              <Text style={[styles.summaryText, { color: colors.mutedForeground }]}>{countLabel(post.commentCount, "comment")}</Text>
            </Pressable>
          )}
        </View>
      )}
      <View style={[styles.actions, { borderTopColor: colors.border }]}>
        <Pressable onPress={() => actions.onLike(post)} accessibilityRole="button" accessibilityState={{ selected: post.likedByMe }} accessibilityLabel="Like" style={styles.action}>
          <Ionicons name={post.likedByMe ? "heart" : "heart-outline"} size={21} color={likeColor} />
          <Text style={[styles.actionText, { color: likeColor }]}>Like</Text>
        </Pressable>
        {!detail && (
          <Pressable onPress={() => actions.onComment(post)} accessibilityRole="button" accessibilityLabel="Comment" style={styles.action}>
            <Ionicons name="chatbubble-outline" size={19} color={colors.mutedForeground} />
            <Text style={[styles.actionText, { color: colors.mutedForeground }]}>Comment</Text>
          </Pressable>
        )}
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: 16, overflow: "hidden", marginBottom: 12 },
  top: { flexDirection: "row", alignItems: "center", gap: 14, padding: 14 },
  avatar: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", marginRight: -3 },
  avatarText: { fontSize: 15, fontWeight: "700" },
  author: { fontSize: 15, fontWeight: "700" },
  time: { fontSize: 12, marginTop: 2 },
  text: { paddingHorizontal: 14, paddingBottom: 13, gap: 5 },
  title: { fontSize: 16, fontWeight: "700", lineHeight: 22 },
  body: { fontSize: 15, lineHeight: 22 },
  grid: { gap: 3 },
  gridRow: { flexDirection: "row", gap: 3 },
  tile: { flex: 1, overflow: "hidden" },
  more: { ...StyleSheet.absoluteFill, backgroundColor: "rgba(0,0,0,0.5)", alignItems: "center", justifyContent: "center" },
  moreText: { color: "#fff", fontSize: 26, fontWeight: "700" },
  summary: { flexDirection: "row", alignItems: "center", paddingHorizontal: 14 },
  summaryItem: { minHeight: 38, flexDirection: "row", alignItems: "center", gap: 6 },
  summaryText: { fontSize: 13 },
  actions: { flexDirection: "row", borderTopWidth: StyleSheet.hairlineWidth },
  action: { flex: 1, minHeight: 46, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 7 },
  actionText: { fontSize: 14, fontWeight: "600" },
});
