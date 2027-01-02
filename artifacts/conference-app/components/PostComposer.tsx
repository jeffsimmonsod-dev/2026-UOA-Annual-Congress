import { Ionicons } from "@expo/vector-icons";
import { Image as ExpoImage } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import React, { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Alert, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { PollEditor } from "@/components/PollEditor";
import { Avatar } from "@/components/PostCard";
import { showActionError } from "@/components/CommunityFeatures";
import conferenceConfig from "@/conference.config";
import { useColors } from "@/hooks/useColors";
import { CommunityRequestError, sessionRequest, uploadPostPhoto, type PostUpload } from "@/services/community";
import { canSharePost, isSamePost, MAX_POST_BODY, MAX_POST_PHOTOS, MAX_POST_TITLE, newDraftKey, type FeedPost } from "@/utils/communityFeed";
import { cleanPoll, isSamePoll, newPollDraft, pollProblem, type PollDraft } from "@/utils/polls";

/** Photo-library picker for posts. Returns [] when cancelled or not allowed. */
export async function pickPostPhotos(limit: number): Promise<string[]> {
  if (limit < 1) return [];
  if (Platform.OS !== "web") {
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== "granted") {
      Alert.alert("Permission needed", "Please allow access to your photo library to share photos.");
      return [];
    }
  }
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ["images"],
    // Whole photos (no crop step, which the picker can't combine with choosing
    // several), so compress more to keep uploads small on venue Wi-Fi.
    quality: 0.5,
    allowsMultipleSelection: true,
    selectionLimit: limit,
    orderedSelection: true,
  });
  // Some Android pickers ignore selectionLimit.
  return result.canceled ? [] : result.assets.slice(0, limit).map((asset) => asset.uri);
}

interface DraftPhoto { uri: string; upload?: PostUpload }

export function PostComposer({
  visible, initialPhotos, name, onClose, onPosted,
}: {
  visible: boolean;
  /** Photos picked before opening (the "Photo" shortcut in the feed). */
  initialPhotos: string[];
  name: string;
  onClose: () => void;
  /** `keepOpen`: the draft still holds something that was not posted. */
  onPosted: (post: FeedPost, deleteToken: string | undefined, keepOpen: boolean) => void;
}) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [photos, setPhotos] = useState<DraftPhoto[]>([]);
  const [poll, setPoll] = useState<PollDraft | null>(null);
  const [progress, setProgress] = useState("");
  const busy = useRef(false);
  // Same key for every try of this draft: if a try went through but its answer
  // got lost, the server returns that post instead of creating a second one.
  const draftKey = useRef("");
  const sending = progress !== "";
  const problem = poll ? pollProblem(poll) : "";
  const ready = canSharePost({ body, photoCount: photos.length, poll: !poll ? "none" : problem ? "unfinished" : "ready" }) && !!name.trim() && !sending;

  const addPhotos = (uris: string[]) =>
    setPhotos((current) => [...current, ...uris.map((uri) => ({ uri }))].slice(0, MAX_POST_PHOTOS));
  // Closing keeps the draft, so photos from the shortcut are added to it.
  useEffect(() => { if (initialPhotos.length) addPhotos(initialPhotos); }, [initialPhotos]);

  const choosePhotos = async () => {
    try { addPhotos(await pickPostPhotos(MAX_POST_PHOTOS - photos.length)); }
    catch (error) { showActionError("Could not open your photos", error); }
  };

  const share = async () => {
    if (!ready || busy.current) return;
    busy.current = true;
    // Already-uploaded photos keep their upload, so trying again doesn't send them twice.
    const uploaded = photos.map((photo) => ({ ...photo }));
    try {
      for (let index = 0; index < uploaded.length; index += 1) {
        setProgress(uploaded.length === 1 ? "Uploading photo…" : `Uploading photo ${index + 1} of ${uploaded.length}…`);
        uploaded[index].upload ??= await uploadPostPhoto(uploaded[index].uri);
      }
      setProgress("Posting…");
      const uploads = uploaded.flatMap((photo) => photo.upload ?? []);
      const draft = { title: title.trim(), body: body.trim() };
      const draftPoll = poll && cleanPoll(poll);
      draftKey.current ||= newDraftKey();
      const data = await sessionRequest<{ post: FeedPost; deleteToken?: string }>("/api/community/posts", {
        method: "POST",
        body: { name: name.trim(), ...draft, photoIds: uploads.map((upload) => upload.id), clientKey: draftKey.current, ...(draftPoll ? { poll: draftPoll } : {}) },
      });
      draftKey.current = "";
      // A server without polls answers with the post alone; that still counts as posted.
      const samePoll = data.post.poll === undefined || isSamePoll(data.post.poll, draftPoll);
      if (samePoll && isSamePost(data.post, { ...draft, body: draft.body || (draftPoll?.question ?? ""), photos: uploads.map((upload) => upload.objectPath) })) {
        setTitle(""); setBody(""); setPhotos([]); setPoll(null);
        onPosted(data.post, data.deleteToken, false);
      } else {
        // Those uploads can't be used in another post; a new one sends the photos again.
        setPhotos(uploaded.map(({ uri }) => ({ uri })));
        onPosted(data.post, data.deleteToken, true);
        showActionError("Already posted", new Error("Your first try went through, so that post is in the feed without your latest changes. Your draft is still here if you want to share it as a new post."));
      }
    } catch (error) {
      // 409: the server no longer has these uploads; send them again next time.
      // 410: an earlier try was shared, then deleted; the next tap is a new post.
      const status = error instanceof CommunityRequestError ? error.status : 0;
      if (status === 410) draftKey.current = "";
      const expired = status === 409 || status === 410;
      setPhotos(expired ? uploaded.map(({ uri }) => ({ uri })) : uploaded);
      showActionError("Not posted yet", error);
    } finally {
      busy.current = false;
      setProgress("");
    }
  };
  const close = () => { if (!busy.current) onClose(); };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={close}>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: colors.background, paddingTop: Platform.OS === "web" ? 67 : insets.top }}>
        <View style={[styles.header, { borderBottomColor: colors.border }]}>
          <Pressable onPress={close} disabled={sending} hitSlop={8} style={styles.headerSide} accessibilityRole="button" accessibilityLabel="Close new post">
            <Ionicons name="close" size={26} color={colors.primary} />
          </Pressable>
          <Text style={[styles.headerTitle, { color: colors.foreground }]}>New post</Text>
          <View style={[styles.headerSide, { alignItems: "flex-end" }]}>
            <Pressable onPress={share} disabled={!ready} accessibilityRole="button" accessibilityState={{ disabled: !ready }} style={[styles.postButton, { backgroundColor: colors.primary, opacity: ready ? 1 : 0.45 }]}>
              <Text style={styles.postButtonText}>Post</Text>
            </Pressable>
          </View>
        </View>
        {sending && (
          <View style={[styles.progress, { backgroundColor: colors.muted }]}>
            <ActivityIndicator size="small" color={colors.primary} />
            <Text style={{ color: colors.foreground, fontSize: 13 }}>{progress}</Text>
          </View>
        )}
        <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive">
          <View style={styles.authorRow}>
            <Avatar name={name} />
            <View style={{ flex: 1 }}>
              <Text style={[styles.author, { color: colors.foreground }]}>{name.trim()}</Text>
              <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>Everyone in the app can see your post</Text>
            </View>
          </View>
          <TextInput value={title} onChangeText={setTitle} editable={!sending} maxLength={MAX_POST_TITLE} placeholder="Title (optional)" accessibilityLabel="Title, optional" placeholderTextColor={colors.mutedForeground} style={[styles.title, { color: colors.foreground, borderBottomColor: colors.border }]} />
          <TextInput value={body} onChangeText={setBody} editable={!sending} multiline maxLength={MAX_POST_BODY} textAlignVertical="top" placeholder="What's on your mind?" accessibilityLabel="Message" placeholderTextColor={colors.mutedForeground} style={[styles.body, { color: colors.foreground }]} />
          {poll && <PollEditor draft={poll} disabled={sending} onChange={setPoll} onRemove={() => setPoll(null)} />}
          {photos.length > 0 && (
            <>
              <View style={styles.thumbs}>
                {photos.map((photo, index) => (
                  <View key={`${photo.uri}-${index}`} style={styles.thumb}>
                    <ExpoImage source={{ uri: photo.uri }} style={[StyleSheet.absoluteFill, { borderRadius: 12, backgroundColor: colors.muted }]} contentFit="cover" />
                    {!sending && (
                      <Pressable onPress={() => setPhotos((current) => current.filter((_, i) => i !== index))} hitSlop={8} accessibilityRole="button" accessibilityLabel={`Remove photo ${index + 1}`} style={styles.removeThumb}>
                        <Ionicons name="close" size={16} color="#fff" />
                      </Pressable>
                    )}
                  </View>
                ))}
              </View>
              <View style={[styles.consent, { backgroundColor: colors.muted, borderColor: colors.border }]}>
                <Ionicons name="information-circle-outline" size={16} color={colors.mutedForeground} />
                <Text style={[styles.consentText, { color: colors.mutedForeground }]}>
                  By sharing {photos.length === 1 ? "this photo" : "these photos"} you consent to {photos.length === 1 ? "it" : "them"} being used by the {conferenceConfig.organizationName} for marketing and promotional purposes.
                </Text>
              </View>
            </>
          )}
        </ScrollView>
        <View style={[styles.toolbar, { borderTopColor: colors.border, paddingBottom: Platform.OS === "web" ? 24 : insets.bottom + 10 }]}>
          <Pressable onPress={choosePhotos} disabled={sending || photos.length >= MAX_POST_PHOTOS} accessibilityRole="button" style={[styles.addPhotos, { backgroundColor: colors.muted, opacity: sending || photos.length >= MAX_POST_PHOTOS ? 0.5 : 1 }]}>
            <Ionicons name="images-outline" size={20} color={colors.primary} />
            <Text style={{ color: colors.foreground, fontWeight: "600", fontSize: 14 }}>{photos.length ? "Add more photos" : "Add photos"}</Text>
          </Pressable>
          {!poll && (
            <Pressable onPress={() => setPoll(newPollDraft())} disabled={sending} accessibilityRole="button" style={[styles.addPhotos, { backgroundColor: colors.muted, opacity: sending ? 0.5 : 1 }]}>
              <Ionicons name="stats-chart-outline" size={18} color={colors.primary} />
              <Text style={{ color: colors.foreground, fontWeight: "600", fontSize: 14 }}>Add poll</Text>
            </Pressable>
          )}
          <Text numberOfLines={2} style={{ flex: 1, textAlign: "right", color: colors.mutedForeground, fontSize: 12 }}>{problem || (photos.length ? `${photos.length} of ${MAX_POST_PHOTOS}` : "")}</Text>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  header: { minHeight: 54, flexDirection: "row", alignItems: "center", paddingHorizontal: 14, borderBottomWidth: StyleSheet.hairlineWidth },
  headerSide: { width: 76 },
  headerTitle: { flex: 1, textAlign: "center", fontSize: 17, fontWeight: "700" },
  postButton: { borderRadius: 18, paddingHorizontal: 18, paddingVertical: 9 },
  postButtonText: { color: "#fff", fontWeight: "700", fontSize: 14 },
  progress: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 9, paddingVertical: 10 },
  content: { padding: 16, gap: 12, width: "100%", maxWidth: 720, alignSelf: "center" },
  authorRow: { flexDirection: "row", alignItems: "center", gap: 11 },
  author: { fontSize: 15, fontWeight: "700" },
  title: { fontSize: 17, fontWeight: "600", paddingVertical: 11, borderBottomWidth: StyleSheet.hairlineWidth },
  body: { fontSize: 17, lineHeight: 24, minHeight: 130, paddingVertical: 8 },
  thumbs: { flexDirection: "row", flexWrap: "wrap", gap: 9 },
  thumb: { width: 104, height: 104 },
  removeThumb: { position: "absolute", top: 5, right: 5, width: 26, height: 26, borderRadius: 13, backgroundColor: "rgba(0,0,0,0.6)", alignItems: "center", justifyContent: "center" },
  consent: { flexDirection: "row", gap: 8, borderWidth: 1, borderRadius: 12, padding: 12 },
  consentText: { flex: 1, fontSize: 12, lineHeight: 17 },
  toolbar: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 16, paddingTop: 10, borderTopWidth: StyleSheet.hairlineWidth },
  addPhotos: { flexDirection: "row", alignItems: "center", gap: 8, borderRadius: 20, paddingHorizontal: 15, paddingVertical: 10 },
});
