import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect } from "expo-router";
import React, { useCallback, useRef, useState } from "react";
import { ActivityIndicator, AppState, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { confirmDestructiveAction, errorText, ReportDialog, showActionError } from "@/components/CommunityFeatures";
import conferenceConfig from "@/conference.config";
import { useColors } from "@/hooks/useColors";
import { sessionRequest } from "@/services/community";
import { newDraftKey } from "@/utils/communityFeed";

interface Question { id: number; body: string; upvotes: number; upvotedByMe: boolean; mine: boolean; answered: boolean }
type List = { questions: Question[] };

const QUESTION_MAX = 280;
const REFRESH_MS = 20_000;
const SHOWN_AT_FIRST = 5;

/** Questions for the presenter, on a course's page: ask, upvote, delete your own. */
export default function CourseQuestions({ sessionId }: { sessionId: string }) {
  const colors = useColors();
  const [questions, setQuestions] = useState<Question[] | null>(null);
  const [error, setError] = useState("");
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [reporting, setReporting] = useState<Question | null>(null);
  // Same key for every try of one question, so a lost answer never asks it twice.
  const draftKey = useRef("");
  const version = useRef(0);
  const path = `/api/session-questions/${encodeURIComponent(sessionId)}`;

  /** Every answer is the whole list; only the newest request may change the screen. */
  const run = useCallback(async (request: () => Promise<List>) => {
    const mine = ++version.current;
    const data = await request();
    if (mine === version.current) { setQuestions(data.questions); setError(""); }
  }, []);
  const load = useCallback(async () => {
    try { await run(() => sessionRequest<List>(path)); }
    catch { setError("Couldn't load the questions."); }
  }, [path, run]);

  useFocusEffect(useCallback(() => {
    void load();
    const timer = setInterval(() => { if (AppState.currentState === "active") void load(); }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]));

  const ask = async () => {
    if (!text.trim() || sending) return;
    setSending(true);
    draftKey.current ||= newDraftKey();
    try {
      await run(() => sessionRequest<List>(path, { method: "POST", body: { body: text.trim(), clientKey: draftKey.current } }));
      draftKey.current = "";
      setText("");
    } catch (err) { setError(errorText(err)); }
    finally { setSending(false); }
  };
  const edit = (value: string) => { setText(value); setError(""); draftKey.current = ""; };
  const upvote = async (question: Question) => {
    const upvoted = !question.upvotedByMe;
    // Shown at once; the order changes when the server answers.
    setQuestions((list) => list?.map((q) => (q.id === question.id ? { ...q, upvotedByMe: upvoted, upvotes: Math.max(0, q.upvotes + (upvoted ? 1 : -1)) } : q)) ?? null);
    try { await run(() => sessionRequest<List>(`/api/session-questions/question/${question.id}/upvote`, { method: "PUT", body: { upvoted } })); }
    catch (err) { showActionError("Upvote not saved", err); void load(); }
  };
  const remove = (question: Question) => confirmDestructiveAction("Delete question", "Delete your question? This cannot be undone.", async () => {
    try { await run(() => sessionRequest<List>(`/api/session-questions/question/${question.id}`, { method: "DELETE" })); }
    catch (err) { showActionError("Delete failed", err); void load(); }
  });
  const report = async (reason: string) => {
    if (reporting) await sessionRequest("/api/community/reports", { method: "POST", body: { type: "question", id: reporting.id, reason } });
  };

  const shown = showAll ? questions : questions?.slice(0, SHOWN_AT_FIRST);
  const more = (questions?.length ?? 0) - (shown?.length ?? 0);
  return (
    <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
      <View>
        <Text accessibilityRole="header" style={[styles.title, { color: colors.foreground }]}>Questions for the presenter</Text>
        <Text style={[styles.hint, { color: colors.mutedForeground }]}>Attendees and the presenter won't see your name. {conferenceConfig.organizationShortName} staff can.</Text>
      </View>
      <View>
        <TextInput
          value={text}
          onChangeText={edit}
          editable={!sending}
          multiline
          maxLength={QUESTION_MAX}
          textAlignVertical="top"
          placeholder="Ask a question"
          accessibilityLabel="Your question"
          placeholderTextColor={colors.mutedForeground}
          style={[styles.input, { color: colors.foreground, backgroundColor: colors.background, borderColor: colors.border }]}
        />
        {text.length > QUESTION_MAX - 60 && <Text style={[styles.left, { color: colors.mutedForeground }]}>{QUESTION_MAX - text.length} characters left</Text>}
      </View>
      {!!text.trim() && (
        <Pressable onPress={() => void ask()} disabled={sending} accessibilityRole="button" style={({ pressed }) => [styles.ask, { backgroundColor: colors.primary, opacity: pressed || sending ? 0.8 : 1 }]}>
          {sending ? <ActivityIndicator color="#fff" /> : <Text style={styles.askText}>Ask question</Text>}
        </Pressable>
      )}
      {!!error && (
        <View style={styles.errorRow}>
          <Text style={[styles.error, { color: colors.destructive }]}>{error}</Text>
          {!questions && <Pressable onPress={() => void load()} hitSlop={10} accessibilityRole="button"><Text style={[styles.link, { color: colors.primary }]}>Try again</Text></Pressable>}
        </View>
      )}
      {!questions && !error && <ActivityIndicator color={colors.primary} />}
      {questions?.length === 0 && <Text style={[styles.hint, { color: colors.mutedForeground }]}>No questions yet. Be the first to ask.</Text>}
      {shown?.map((question) => (
        <View key={question.id} style={[styles.row, { borderTopColor: colors.border }]}>
          <Pressable
            onPress={() => void upvote(question)}
            accessibilityRole="button"
            accessibilityState={{ selected: question.upvotedByMe }}
            accessibilityLabel={`${question.upvotes} ${question.upvotes === 1 ? "upvote" : "upvotes"}. ${question.upvotedByMe ? "Remove your upvote" : "Upvote"}`}
            style={[styles.vote, { borderColor: question.upvotedByMe ? colors.primary : colors.border, backgroundColor: question.upvotedByMe ? `${colors.primary}1a` : colors.background, opacity: question.answered ? 0.6 : 1 }]}
          >
            <Ionicons name={question.upvotedByMe ? "arrow-up-circle" : "arrow-up-circle-outline"} size={21} color={question.upvotedByMe ? colors.primary : colors.mutedForeground} />
            <Text style={[styles.votes, { color: question.upvotedByMe ? colors.primary : colors.foreground }]}>{question.upvotes}</Text>
          </Pressable>
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={[styles.body, { color: question.answered ? colors.mutedForeground : colors.foreground }]}>{question.body}</Text>
            {(question.answered || question.mine) && (
              <Text style={[styles.hint, { color: colors.mutedForeground }]}>{[question.answered && "Answered", question.mine && "Your question"].filter(Boolean).join(" · ")}</Text>
            )}
          </View>
          <Pressable onPress={() => (question.mine ? remove(question) : setReporting(question))} hitSlop={12} accessibilityRole="button" accessibilityLabel={question.mine ? "Delete your question" : "Report question"} style={{ paddingTop: 4 }}>
            <Ionicons name={question.mine ? "trash-outline" : "flag-outline"} size={18} color={colors.mutedForeground} />
          </Pressable>
        </View>
      ))}
      {more > 0 && (
        <Pressable onPress={() => setShowAll(true)} accessibilityRole="button" style={styles.more}>
          <Text style={[styles.link, { color: colors.primary }]}>Show {more} more</Text>
        </Pressable>
      )}
      <ReportDialog visible={!!reporting} onClose={() => setReporting(null)} onSubmit={report} />
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 14, borderWidth: 1, padding: 14, gap: 12 },
  title: { fontSize: 16, fontWeight: "700", marginBottom: 4 },
  hint: { fontSize: 13, lineHeight: 18 },
  input: { minHeight: 48, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 11, fontSize: 15, lineHeight: 21 },
  left: { fontSize: 12, textAlign: "right", marginTop: 4 },
  ask: { minHeight: 46, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  askText: { color: "#fff", fontSize: 15, fontWeight: "700" },
  errorRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  error: { flex: 1, fontSize: 13, lineHeight: 18, fontWeight: "600" },
  link: { fontSize: 14, fontWeight: "700" },
  row: { flexDirection: "row", alignItems: "flex-start", gap: 12, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 12 },
  vote: { width: 50, minHeight: 52, borderWidth: 1, borderRadius: 12, alignItems: "center", justifyContent: "center", gap: 1 },
  votes: { fontSize: 15, fontWeight: "700", fontVariant: ["tabular-nums"] },
  body: { fontSize: 15, lineHeight: 21 },
  more: { minHeight: 40, alignItems: "center", justifyContent: "center" },
});
