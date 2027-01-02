import { Ionicons } from "@expo/vector-icons";
import React, { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useColors } from "@/hooks/useColors";
import { percent, pollStatus, type Poll } from "@/utils/polls";

/** A poll inside a feed post: tap an option to vote, then see the results; tap another to change. */
export function PollCard({ poll, onVote, onClose }: { poll: Poll; onVote: (optionId: number) => Promise<void>; onClose: () => void }) {
  const colors = useColors();
  const [sending, setSending] = useState<number | null>(null);
  const results = poll.options.every((option) => option.votes !== null);
  const best = Math.max(0, ...poll.options.map((option) => option.votes ?? 0));
  const vote = async (optionId: number) => {
    if (sending !== null || optionId === poll.myOptionId) return;
    setSending(optionId);
    try { await onVote(optionId); } finally { setSending(null); }
  };
  return (
    <View style={[styles.poll, { borderColor: colors.border }]}>
      <Text accessibilityRole="header" style={[styles.question, { color: colors.foreground }]}>{poll.question}</Text>
      <View style={{ gap: 8 }} accessibilityRole="radiogroup">
        {poll.options.map((option) => {
          const mine = option.id === poll.myOptionId;
          const share = percent(option.votes ?? 0, poll.totalVotes ?? 0);
          return (
            <Pressable
              key={option.id}
              onPress={() => void vote(option.id)}
              disabled={poll.closed || sending !== null}
              accessibilityRole="radio"
              accessibilityState={{ checked: mine, disabled: poll.closed }}
              accessibilityLabel={results ? `${option.label}, ${share} percent, ${option.votes} ${option.votes === 1 ? "vote" : "votes"}${mine ? ", your vote" : ""}` : option.label}
              style={({ pressed }) => [styles.option, { borderColor: mine ? colors.primary : colors.border, backgroundColor: colors.background, opacity: pressed || (sending !== null && sending !== option.id) ? 0.7 : 1 }]}
            >
              {results && <View style={[styles.bar, { width: `${share}%`, backgroundColor: `${colors.primary}${option.votes === best && best > 0 ? "33" : "1a"}` }]} />}
              {(!poll.closed || mine) && (
                <Ionicons name={mine ? "checkmark-circle" : "ellipse-outline"} size={20} color={mine ? colors.primary : colors.mutedForeground} />
              )}
              <Text style={[styles.label, { color: colors.foreground, fontWeight: mine ? "700" : "500" }]}>{option.label}</Text>
              {results && (
                <View style={styles.numbers}>
                  <Text style={[styles.percent, { color: colors.foreground }]}>{share}%</Text>
                  <Text style={[styles.count, { color: colors.mutedForeground }]}>{option.votes}</Text>
                </View>
              )}
            </Pressable>
          );
        })}
      </View>
      <View style={styles.footer}>
        <Text style={[styles.status, { color: colors.mutedForeground }]}>
          {[pollStatus(poll), poll.closed ? "" : poll.myOptionId === null ? "Vote to see the results" : "Tap another option to change your vote"].filter(Boolean).join("\n")}
        </Text>
        {poll.canClose && (
          <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button">
            <Text style={[styles.close, { color: colors.primary }]}>Close poll</Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  poll: { marginHorizontal: 14, marginBottom: 13, borderWidth: 1, borderRadius: 14, padding: 13, gap: 11 },
  question: { fontSize: 16, fontWeight: "700", lineHeight: 22 },
  option: { minHeight: 46, flexDirection: "row", alignItems: "center", gap: 10, borderWidth: 1.5, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 9, overflow: "hidden" },
  bar: { position: "absolute", left: 0, top: 0, bottom: 0 },
  label: { flex: 1, fontSize: 15, lineHeight: 20 },
  numbers: { alignItems: "flex-end" },
  percent: { fontSize: 15, fontWeight: "700", fontVariant: ["tabular-nums"] },
  count: { fontSize: 12, fontVariant: ["tabular-nums"] },
  footer: { flexDirection: "row", alignItems: "center", gap: 12 },
  status: { flex: 1, fontSize: 13, lineHeight: 18 },
  close: { fontSize: 14, fontWeight: "700" },
});
