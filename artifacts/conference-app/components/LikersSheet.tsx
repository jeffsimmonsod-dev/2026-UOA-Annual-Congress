import { Ionicons } from "@expo/vector-icons";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, FlatList, Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { errorText } from "@/components/CommunityFeatures";
import { Avatar } from "@/components/PostCard";
import { useColors } from "@/hooks/useColors";
import { sessionRequest } from "@/services/community";
import { timeAgo, unnamedLikesNote, type FeedPost, type PostLikes } from "@/utils/communityFeed";

/** "Liked by": everyone who liked a post, newest first. Closed while `post` is null. */
export function LikersSheet({ post, onClose }: { post: Pick<FeedPost, "type" | "id"> | null; onClose: () => void }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [likes, setLikes] = useState<PostLikes | null>(null);
  const [error, setError] = useState("");
  const request = useRef(0);
  const type = post?.type;
  const id = post?.id;

  const load = useCallback(async () => {
    // A late answer for a post closed meanwhile is ignored.
    const current = ++request.current;
    setLikes(null);
    setError("");
    if (!type || !id) return;
    try {
      const data = await sessionRequest<PostLikes>(`/api/community/posts/${type}/${encodeURIComponent(id)}/likes`);
      if (current === request.current) setLikes(data);
    } catch (err) {
      if (current === request.current) setError(errorText(err));
    }
  }, [type, id]);
  useEffect(() => { void load(); }, [load]);

  const note = likes ? unnamedLikesNote(likes) : "";
  return (
    <Modal visible={!!post} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.scrim}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close liked by" />
        <View style={[styles.sheet, { backgroundColor: colors.card, paddingBottom: insets.bottom + 14 }]}>
          <View style={[styles.header, { borderBottomColor: colors.border }]}>
            <Text style={[styles.title, { color: colors.foreground }]}>Liked by{likes?.total ? ` · ${likes.total}` : ""}</Text>
            <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button" accessibilityLabel="Close"><Ionicons name="close" size={23} color={colors.mutedForeground} /></Pressable>
          </View>
          {error ? (
            <View style={styles.message}>
              <Text style={[styles.messageText, { color: colors.mutedForeground }]}>{error}</Text>
              <Pressable onPress={load} accessibilityRole="button" style={[styles.retry, { backgroundColor: colors.primary }]}><Text style={styles.retryText}>Try again</Text></Pressable>
            </View>
          ) : !likes ? (
            <View style={styles.message}><ActivityIndicator color={colors.primary} accessibilityLabel="Loading" /></View>
          ) : (
            <FlatList
              data={likes.likers}
              keyExtractor={(liker, index) => `${index}-${liker.likedAt}`}
              style={{ flexGrow: 0 }}
              contentContainerStyle={{ paddingVertical: 6 }}
              renderItem={({ item }) => (
                <View style={styles.row}>
                  <Avatar name={item.name} />
                  <Text numberOfLines={1} style={[styles.name, { color: colors.foreground }]}>{item.name}</Text>
                  <Text style={[styles.time, { color: colors.mutedForeground }]}>{timeAgo(item.likedAt)}</Text>
                </View>
              )}
              ListEmptyComponent={note ? null : <View style={styles.message}><Text style={[styles.messageText, { color: colors.mutedForeground }]}>No likes yet.</Text></View>}
              ListFooterComponent={note ? <Text style={[styles.note, { color: colors.mutedForeground }]}>{note}</Text> : null}
            />
          )}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrim: { flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(0,0,0,0.42)" },
  sheet: { maxHeight: "75%", minHeight: 220, borderTopLeftRadius: 22, borderTopRightRadius: 22, width: "100%", maxWidth: 720, alignSelf: "center" },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", padding: 18, borderBottomWidth: StyleSheet.hairlineWidth },
  title: { fontSize: 18, fontWeight: "700" },
  row: { flexDirection: "row", alignItems: "center", gap: 14, paddingHorizontal: 18, paddingVertical: 8 },
  name: { flex: 1, fontSize: 15, fontWeight: "600" },
  time: { fontSize: 12 },
  note: { fontSize: 12, lineHeight: 17, paddingHorizontal: 18, paddingVertical: 10 },
  message: { alignItems: "center", gap: 13, padding: 30 },
  messageText: { fontSize: 14, lineHeight: 20, textAlign: "center" },
  retry: { borderRadius: 10, paddingHorizontal: 16, paddingVertical: 10 },
  retryText: { color: "#fff", fontSize: 13, fontWeight: "700" },
});
