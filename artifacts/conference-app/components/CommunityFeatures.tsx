import { Ionicons } from "@expo/vector-icons";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Keyboard,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useFocusEffect } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useColors } from "@/hooks/useColors";
import { CommunityRequestError, sessionRequest, setCommunityProfileName } from "@/services/community";
import { threadComments, timeAgo, type CommentRow, type FeedPost, type PostComment } from "@/utils/communityFeed";

/** The server returns comments in pages of this size. */
const COMMENTS_PAGE = 100;

export function errorText(error: unknown) {
  return error instanceof Error ? error.message : "Something went wrong. Please try again.";
}

export function confirmDestructiveAction(title: string, message: string, onConfirm: () => Promise<void>, confirmLabel = "Delete") {
  const confirm = () => { void onConfirm(); };
  if (Platform.OS === "web") {
    if (typeof window !== "undefined" && window.confirm(`${title}\n\n${message}`)) confirm();
    return;
  }
  Alert.alert(title, message, [
    { text: "Cancel", style: "cancel" },
    { text: confirmLabel, style: "destructive", onPress: confirm },
  ]);
}

export function showActionError(title: string, error: unknown) {
  const message = errorText(error);
  if (Platform.OS === "web" && typeof window !== "undefined") window.alert(`${title}\n\n${message}`);
  else Alert.alert(title, message);
}

export function ReportDialog({
  visible, onClose, onSubmit,
}: { visible: boolean; onClose: () => void; onSubmit: (reason: string) => Promise<void> }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [reason, setReason] = useState("");
  const [customReason, setCustomReason] = useState("");
  const [sending, setSending] = useState(false);
  const options = ["Spam", "Harassment", "Inappropriate content", "Other"];
  useEffect(() => {
    if (visible) {
      setReason("");
      setCustomReason("");
    }
  }, [visible]);
  const submit = async () => {
    const value = reason === "Other" ? customReason.trim() : reason;
    if (!value) {
      Alert.alert("Choose a reason", "Select a reason or describe the issue.");
      return;
    }
    setSending(true);
    try {
      await onSubmit(value);
      setReason("");
      setCustomReason("");
      onClose();
      Alert.alert("Report sent", "Thank you. The community team will review it.");
    } catch (error) {
      Alert.alert("Report failed", errorText(error));
    } finally {
      setSending(false);
    }
  };
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <View style={styles.modalScrim}>
          <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
          <View style={[styles.sheet, { backgroundColor: colors.card, paddingBottom: insets.bottom + 18 }]}>
          <View style={styles.sheetHeader}>
            <Text style={[styles.sheetTitle, { color: colors.foreground }]}>Report content</Text>
            <Pressable onPress={onClose} hitSlop={10}><Ionicons name="close" size={23} color={colors.mutedForeground} /></Pressable>
          </View>
          <Text style={[styles.helperText, { color: colors.mutedForeground }]}>Choose the reason that best describes the issue.</Text>
          {options.map((option) => (
            <Pressable key={option} onPress={() => setReason(option)} style={[styles.reasonOption, { borderColor: reason === option ? colors.primary : colors.border, backgroundColor: reason === option ? `${colors.primary}12` : colors.background }]}>
              <Ionicons name={reason === option ? "radio-button-on" : "radio-button-off"} size={20} color={reason === option ? colors.primary : colors.mutedForeground} />
              <Text style={[styles.bodyText, { color: colors.foreground }]}>{option}</Text>
            </Pressable>
          ))}
          {reason === "Other" && (
            <TextInput value={customReason} onChangeText={setCustomReason} multiline maxLength={300} placeholder="Tell us what happened" placeholderTextColor={colors.mutedForeground} style={[styles.input, styles.multiline, { color: colors.foreground, backgroundColor: colors.background, borderColor: colors.border }]} />
          )}
          <Pressable disabled={sending} onPress={submit} style={[styles.primaryButton, { backgroundColor: colors.primary, opacity: sending ? 0.65 : 1 }]}>
            {sending ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryButtonText}>Send report</Text>}
          </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

/**
 * Comments on any feed post. A post with photos keeps its comments in the photo
 * comments list and a message-only post in the discussion replies, exactly
 * where they were before the feed combined them.
 */
export function PostComments({
  post, header, sessionToken, name, visible, onClose, onCountChange, children,
}: {
  post: Pick<FeedPost, "type" | "id">;
  header?: React.ReactElement;
  sessionToken: string | null;
  name: string;
  visible: boolean;
  onClose: () => void;
  onCountChange?: (count: number) => void;
  /** Dialogs that must open on top of this screen. */
  children?: React.ReactNode;
}) {
  const { type, id } = post;
  const entity = type === "photo" ? "comment" : "reply";
  const postPath = type === "photo"
    ? `/api/community/photos/${encodeURIComponent(id)}/comments`
    : `/api/community/discussions/${encodeURIComponent(id)}/replies`;
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [comments, setComments] = useState<PostComment[]>([]);
  const [body, setBody] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [sending, setSending] = useState(false);
  const [restricted, setRestricted] = useState(false);
  const [error, setError] = useState("");
  const [reportTarget, setReportTarget] = useState<string | null>(null);
  const [replyTo, setReplyTo] = useState<PostComment | null>(null);
  const input = useRef<TextInput>(null);
  const rows = useMemo(() => threadComments(comments), [comments]);
  const canPost = !!name.trim() && !restricted;

  const load = useCallback(async () => {
    if (!sessionToken) { setError("Your photo session is not ready. Please try again."); setLoading(false); return; }
    try {
      setError("");
      const loaded: PostComment[] = [];
      for (;;) {
        const page = `limit=${COMMENTS_PAGE}&offset=${loaded.length}`;
        const next = type === "photo"
          ? (await sessionRequest<{ comments?: PostComment[] }>(`${postPath}?${page}`)).comments ?? []
          : (await sessionRequest<{ discussion: { replies?: PostComment[] } }>(`/api/community/discussions/${encodeURIComponent(id)}?${page}`)).discussion.replies ?? [];
        // A server without paging for this post repeats the first page.
        const known = new Set(loaded.map((comment) => comment.id));
        const fresh = next.filter((comment) => !known.has(comment.id));
        loaded.push(...fresh);
        if (next.length < COMMENTS_PAGE || fresh.length === 0) break;
      }
      setComments(loaded);
      // The comment being answered was deleted or hidden meanwhile.
      setReplyTo((current) => (current && loaded.some((comment) => comment.id === current.id) ? current : null));
      return loaded.length;
    } catch (err) { setError(errorText(err)); }
    finally { setLoading(false); setRefreshing(false); }
  }, [type, id, postPath, sessionToken]);

  const reload = async () => {
    const count = await load();
    if (count !== undefined) onCountChange?.(count);
  };

  useEffect(() => { if (visible) load(); }, [visible, load]);
  useEffect(() => {
    if (!visible || !sessionToken || !name.trim()) return;
    setCommunityProfileName(name);
    sessionRequest<{ restricted: boolean }>("/api/community/profile", { method: "POST", body: { name: name.trim() } })
      .then((data) => setRestricted(data.restricted))
      .catch((err) => setError(errorText(err)));
  }, [visible, sessionToken, name]);

  const submit = async () => {
    if (!sessionToken || !name.trim() || !body.trim()) return;
    setSending(true);
    try {
      await sessionRequest(postPath, { method: "POST", body: { name: name.trim(), body: body.trim(), ...(replyTo ? { parentId: replyTo.id } : {}) } });
      setBody("");
      setReplyTo(null);
      await reload();
    } catch (err) {
      showActionError(replyTo ? "Reply not sent" : "Comment not sent", err);
      // The text stays; reloading shows whether the comment is still there.
      if (err instanceof CommunityRequestError && err.status === 404) await reload();
    }
    finally { setSending(false); }
  };
  const startReply = (comment: PostComment) => {
    setReplyTo(comment);
    // Android: after the back button closes the keyboard the field keeps focus,
    // and focusing it again would not reopen the keyboard.
    if (input.current?.isFocused() && !Keyboard.isVisible()) input.current.blur();
    setTimeout(() => input.current?.focus(), 50);
  };
  const removeComment = ({ comment, replyCount }: CommentRow) => confirmDestructiveAction("Delete comment", replyCount > 0 ? "Remove this comment? Replies to it will stay." : "Remove this comment?", async () => {
      try {
        await sessionRequest(`/api/community/${entity}/${encodeURIComponent(comment.id)}`, { method: "DELETE" });
        await reload();
      } catch (err) { showActionError("Delete failed", err); }
  });
  const sendReport = async (reason: string) => {
    if (!sessionToken || !reportTarget) throw new Error("Your photo session is not ready.");
    await sessionRequest("/api/community/reports", { method: "POST", body: { type: entity, id: reportTarget, reason } });
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior="padding" style={[styles.screen, { backgroundColor: colors.background, paddingTop: Platform.OS === "web" ? 67 : insets.top }]}>
        <View style={[styles.navHeader, { borderBottomColor: colors.border }]}>
          <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={onClose} style={styles.navSide}><Ionicons name="chevron-back" size={25} color={colors.primary} /></Pressable>
          <Text style={[styles.navTitle, { color: colors.foreground }]}>Comments</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Refresh comments" onPress={() => { setRefreshing(true); void reload(); }} style={styles.navSide}><Ionicons name="refresh" size={20} color={colors.primary} /></Pressable>
        </View>
        {restricted && <Text style={[styles.restrictionBanner, { color: colors.destructive ?? colors.primary, backgroundColor: colors.muted }]}>Your community account is restricted. You can read comments but cannot post.</Text>}
        {!name.trim() && <Text style={[styles.restrictionBanner, { color: colors.mutedForeground, backgroundColor: colors.muted }]}>Complete your attendee profile to join the conversation.</Text>}
        {!!error && <Text style={[styles.errorText, { color: colors.destructive ?? "#b42318" }]}>{error}</Text>}
        <FlatList
          data={rows}
          keyExtractor={({ comment }) => String(comment.id)}
          keyboardDismissMode="interactive"
          keyboardShouldPersistTaps="handled"
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void reload(); }} tintColor={colors.primary} />}
          contentContainerStyle={{ padding: 16, paddingBottom: 16, flexGrow: 1 }}
          ListHeaderComponent={header}
          ListEmptyComponent={loading ? <ActivityIndicator color={colors.primary} style={{ marginTop: 24 }} /> : <Text style={[styles.emptyMessage, { color: colors.mutedForeground }]}>No comments yet. Start the conversation.</Text>}
          renderItem={({ item }) => {
            const { comment, isReply } = item;
            const kind = isReply ? "reply" : "comment";
            return (
              <View style={isReply ? [styles.replyRow, { borderLeftColor: colors.border }] : undefined}>
                <View style={[styles.commentCard, isReply && styles.replyCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
                  <View style={styles.commentTop}>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.author, { color: colors.foreground }]}>{comment.authorName}</Text>
                      <Text style={[styles.time, { color: colors.mutedForeground }]}>{timeAgo(comment.createdAt)}</Text>
                    </View>
                    <Pressable accessibilityRole="button" accessibilityLabel={`Report ${kind}`} hitSlop={8} onPress={() => setReportTarget(String(comment.id))}><Ionicons name="flag-outline" size={19} color={colors.mutedForeground} /></Pressable>
                    {comment.canDelete && <Pressable accessibilityRole="button" accessibilityLabel={`Delete ${kind}`} hitSlop={8} onPress={() => removeComment(item)}><Ionicons name="trash-outline" size={18} color={colors.mutedForeground} /></Pressable>}
                  </View>
                  <Text style={[styles.bodyText, { color: colors.foreground }]}>{comment.body}</Text>
                  {canPost && (
                    <Pressable onPress={() => startReply(comment)} hitSlop={8} accessibilityRole="button" accessibilityLabel={`Reply to ${comment.authorName}`} style={styles.replyButton}>
                      <Ionicons name="arrow-undo-outline" size={15} color={colors.primary} />
                      <Text style={[styles.replyButtonText, { color: colors.primary }]}>Reply</Text>
                    </Pressable>
                  )}
                </View>
              </View>
            );
          }}
        />
        {replyTo && canPost && (
          <View style={[styles.replyBar, { backgroundColor: colors.muted, borderTopColor: colors.border }]}>
            <Text numberOfLines={1} style={[styles.replyBarText, { color: colors.mutedForeground }]}>Replying to <Text style={{ color: colors.foreground, fontWeight: "700" }}>{replyTo.authorName}</Text></Text>
            <Pressable onPress={() => setReplyTo(null)} hitSlop={10} accessibilityRole="button" accessibilityLabel="Cancel reply"><Ionicons name="close" size={20} color={colors.mutedForeground} /></Pressable>
          </View>
        )}
        <View style={[styles.composer, { borderTopColor: colors.border, paddingBottom: Platform.OS === "web" ? 34 : insets.bottom + 10, backgroundColor: colors.background }]}>
          <TextInput ref={input} value={body} onChangeText={setBody} maxLength={1000} multiline editable={canPost} placeholder={restricted ? "Posting is currently unavailable" : !name.trim() ? "Profile name required to comment" : replyTo ? "Write a reply" : "Add a comment"} placeholderTextColor={colors.mutedForeground} style={[styles.input, styles.commentInput, { color: colors.foreground, backgroundColor: colors.card, borderColor: colors.border }]} />
          <Pressable accessibilityRole="button" accessibilityLabel={replyTo ? "Send reply" : "Send comment"} disabled={sending || !canPost || !body.trim()} onPress={submit} style={[styles.sendButton, { backgroundColor: colors.primary, opacity: sending || !canPost || !body.trim() ? 0.5 : 1 }]}><Ionicons name="send" size={18} color="#fff" /></Pressable>
        </View>
        <ReportDialog visible={!!reportTarget} onClose={() => setReportTarget(null)} onSubmit={sendReport} />
        {children}
      </KeyboardAvoidingView>
    </Modal>
  );
}

interface Leader { name: string; points: number; rank: number }

export function CommunityLeaderboard({ sessionToken, name }: { sessionToken: string | null; name: string }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [leaders, setLeaders] = useState<Leader[]>([]);
  const [me, setMe] = useState<Leader | null>(null);
  const [cutoffAt, setCutoffAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [scoreInfo, setScoreInfo] = useState(false);

  const load = useCallback(async () => {
    if (!sessionToken) { setError("Your photo session is not ready. Please try again."); setLoading(false); setRefreshing(false); return; }
    try {
      setError("");
      const data = await sessionRequest<{ leaders: Leader[]; me: Leader | null; cutoffAt: string | null }>("/api/community/leaderboard");
      setLeaders(data.leaders ?? []);
      setMe(data.me ?? null);
      setCutoffAt(data.cutoffAt ?? null);
    } catch (err) { setError(errorText(err)); }
    finally { setLoading(false); setRefreshing(false); }
  }, [sessionToken]);
  const syncProfile = useCallback(async () => {
    if (!sessionToken || !name.trim()) return;
    setCommunityProfileName(name);
    try {
      await sessionRequest("/api/community/profile", { method: "POST", body: { name: name.trim() } });
    } catch (err) { setError(errorText(err)); }
  }, [sessionToken, name]);
  useFocusEffect(useCallback(() => { setLoading(true); load(); syncProfile(); }, [load, syncProfile]));
  const listRefresh = () => { setRefreshing(true); load(); };

  return (
    <View style={[styles.screen, { backgroundColor: colors.background }]}>
      {!!error && <Text style={[styles.errorText, { color: colors.destructive ?? "#b42318" }]}>{error}</Text>}
      <FlatList
        data={leaders}
        keyExtractor={(item) => `${item.rank}-${item.name}`}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={listRefresh} tintColor={colors.primary} />}
        contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 16, paddingBottom: insets.bottom + 100, gap: 10 }}
        ListHeaderComponent={
          <View style={[styles.scoreCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <View style={styles.scoreHeader}>
              <View style={{ flex: 1 }}><Text style={[styles.sectionEyebrow, { color: colors.primary }]}>COMMUNITY SCORE</Text><Text style={[styles.scoreTitle, { color: colors.foreground }]}>Show up. Join in.</Text></View>
              <Pressable onPress={() => setScoreInfo(true)} accessibilityLabel="How scoring works"><Ionicons name="information-circle-outline" size={24} color={colors.primary} /></Pressable>
            </View>
            {me ? <View style={[styles.myRankRow, { borderTopColor: colors.border }]}><View><Text style={[styles.smallLabel, { color: colors.mutedForeground }]}>YOUR RANK</Text><Text style={[styles.myRankName, { color: colors.foreground }]}>{me.name}</Text></View><View style={{ alignItems: "flex-end" }}><Text style={[styles.rankNumber, { color: colors.primary }]}>#{me.rank}</Text><Text style={[styles.points, { color: colors.mutedForeground }]}>{me.points} points</Text></View></View> : <Text style={[styles.helperText, { color: colors.mutedForeground }]}>Your rank will appear here when you earn community points.</Text>}
            {!!cutoffAt && <Text style={[styles.cutoffText, { color: colors.mutedForeground }]}>Scores through {new Date(cutoffAt).toLocaleDateString()}</Text>}
            <Text style={[styles.listTitle, { color: colors.foreground }]}>Top contributors</Text>
          </View>
        }
        ListEmptyComponent={loading ? <ActivityIndicator color={colors.primary} style={{ marginTop: 30 }} /> : <Text style={[styles.emptyMessage, { color: colors.mutedForeground }]}>No leaderboard scores yet.</Text>}
        renderItem={({ item }) => (
          <View style={[styles.leaderRow, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <Text style={[styles.leaderRank, { color: item.rank <= 3 ? colors.primary : colors.mutedForeground }]}>{String(item.rank).padStart(2, "0")}</Text>
            <View style={{ flex: 1 }}><Text style={[styles.author, { color: colors.foreground }]}>{item.name}</Text><Text style={[styles.time, { color: colors.mutedForeground }]}>{item.points} points</Text></View>
            {item.rank <= 3 && <Ionicons name="trophy-outline" size={19} color={colors.primary} />}
          </View>
        )}
      />
      <Modal visible={scoreInfo} transparent animationType="fade" onRequestClose={() => setScoreInfo(false)}>
        <View style={styles.centerOverlay}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setScoreInfo(false)} accessibilityLabel="Close scoring information" />
          <View style={[styles.infoCard, { backgroundColor: colors.card }]}>
            <Text style={[styles.sheetTitle, { color: colors.primary }]}>How to earn points</Text>
            <ScrollView style={{ flexGrow: 0, flexShrink: 1 }} contentContainerStyle={styles.scoreRules} showsVerticalScrollIndicator>
              {[
                { action: "Share a post with photos", points: "+5", limit: "First 2 per day · up to 10 points. A post counts once, however many photos it has and with or without a message." },
                { action: "Share a message without photos", points: "+5", limit: "First 2 per day · up to 10 points" },
                { action: "Comment on a post", points: "+3", limit: "First 5 comments per day · up to 15 points" },
                { action: "Receive a photo like", points: "+1", limit: "Likes on your posts with photos. One per other attendee per day · up to 10 points" },
              ].map(rule => (
                <View key={rule.action} style={[styles.scoreRule, { borderBottomColor: colors.border }]}>
                  <View style={styles.scoreRuleHeading}>
                    <Text style={[styles.author, { color: colors.foreground }]}>{rule.action}</Text>
                    <Text style={[styles.scoreRulePoints, { color: colors.primary }]}>{rule.points}</Text>
                  </View>
                  <Text style={[styles.bodyText, { color: colors.mutedForeground }]}>{rule.limit}</Text>
                </View>
              ))}
              <Text style={[styles.bodyText, { color: colors.mutedForeground }]}>
                Giving likes earns no points, and liking your own posts does not count. Likes on posts without photos earn no points. You can earn up to 45 points per day. Daily limits reset at midnight UTC.
              </Text>
              <Text style={[styles.bodyText, { color: colors.mutedForeground }]}>
                Hidden or deleted content does not earn points. If organizers set a prize scoring cutoff, activity after that time earns no points, but you can still participate.
              </Text>
            </ScrollView>
            <Pressable onPress={() => setScoreInfo(false)} style={[styles.primaryButton, { backgroundColor: colors.primary }]} accessibilityRole="button">
              <Text style={styles.primaryButtonText}>Got it</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  modalScrim: { flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(0,0,0,0.42)" },
  sheet: { padding: 20, borderTopLeftRadius: 22, borderTopRightRadius: 22, gap: 12 },
  sheetHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  sheetTitle: { fontSize: 20, fontWeight: "700" },
  helperText: { fontSize: 13, lineHeight: 19 },
  reasonOption: { borderWidth: 1, borderRadius: 12, padding: 12, flexDirection: "row", alignItems: "center", gap: 10 },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontSize: 15 },
  multiline: { minHeight: 90, textAlignVertical: "top" },
  primaryButton: { minHeight: 48, borderRadius: 12, alignItems: "center", justifyContent: "center", paddingHorizontal: 18, marginTop: 2 },
  primaryButtonText: { color: "#fff", fontWeight: "700", fontSize: 15 },
  bodyText: { fontSize: 14, lineHeight: 21 },
  navHeader: { minHeight: 52, flexDirection: "row", alignItems: "center", borderBottomWidth: StyleSheet.hairlineWidth, paddingHorizontal: 12 },
  navSide: { width: 40, alignItems: "flex-start" },
  navTitle: { flex: 1, textAlign: "center", fontSize: 17, fontWeight: "700" },
  restrictionBanner: { padding: 11, marginHorizontal: 16, marginTop: 10, borderRadius: 10, fontSize: 13, lineHeight: 18 },
  errorText: { marginHorizontal: 16, marginTop: 10, fontSize: 13, lineHeight: 19 },
  emptyMessage: { textAlign: "center", padding: 26, fontSize: 14, lineHeight: 20 },
  commentCard: { borderWidth: 1, borderRadius: 14, padding: 14, marginBottom: 10, gap: 9 },
  replyRow: { marginLeft: 14, paddingLeft: 12, borderLeftWidth: 2 },
  replyCard: { padding: 12, gap: 7 },
  replyButton: { flexDirection: "row", alignItems: "center", gap: 5, alignSelf: "flex-start", minHeight: 24 },
  replyButtonText: { fontSize: 13, fontWeight: "600" },
  replyBar: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 9, borderTopWidth: StyleSheet.hairlineWidth },
  replyBarText: { flex: 1, fontSize: 13 },
  commentTop: { flexDirection: "row", alignItems: "center", gap: 14 },
  author: { fontSize: 14, fontWeight: "700" },
  time: { fontSize: 12, marginTop: 3 },
  composer: { flexDirection: "row", alignItems: "flex-end", gap: 9, paddingHorizontal: 14, paddingTop: 10, borderTopWidth: StyleSheet.hairlineWidth },
  commentInput: { flex: 1, minHeight: 44, maxHeight: 110, paddingVertical: 10 },
  sendButton: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  scoreCard: { borderWidth: 1, borderRadius: 18, padding: 17, marginBottom: 6 },
  scoreHeader: { flexDirection: "row", alignItems: "center", marginBottom: 18 },
  sectionEyebrow: { fontSize: 10, fontWeight: "800", letterSpacing: 1.25 },
  scoreTitle: { fontSize: 21, fontWeight: "700", marginTop: 4 },
  myRankRow: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 14, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  smallLabel: { fontSize: 10, letterSpacing: 1, fontWeight: "700" },
  myRankName: { fontSize: 16, fontWeight: "700", marginTop: 4 },
  rankNumber: { fontSize: 26, fontWeight: "800" },
  points: { fontSize: 12 },
  cutoffText: { marginTop: 12, fontSize: 11 },
  listTitle: { fontSize: 16, fontWeight: "700", marginTop: 18, marginBottom: 5 },
  leaderRow: { borderWidth: 1, borderRadius: 13, padding: 14, flexDirection: "row", alignItems: "center", gap: 13 },
  leaderRank: { fontSize: 17, fontWeight: "800", width: 30 },
  infoCard: { width: "88%", maxWidth: 430, maxHeight: "80%", borderRadius: 18, padding: 22, gap: 16 },
  scoreRules: { gap: 12 },
  scoreRule: { gap: 4, paddingBottom: 12, borderBottomWidth: StyleSheet.hairlineWidth },
  scoreRuleHeading: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  scoreRulePoints: { fontSize: 18, fontWeight: "800" },
  centerOverlay: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(0,0,0,0.45)" },
});