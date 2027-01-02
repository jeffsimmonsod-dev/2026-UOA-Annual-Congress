import { Ionicons } from "@expo/vector-icons";
import React from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useColors } from "@/hooks/useColors";
import { MAX_POLL_OPTION, MAX_POLL_OPTIONS, MAX_POLL_QUESTION, MIN_POLL_OPTIONS, POLL_CLOSING_CHOICES, type PollDraft } from "@/utils/polls";

/** The poll part of a new post. */
export function PollEditor({ draft, disabled, onChange, onRemove }: { draft: PollDraft; disabled: boolean; onChange: (draft: PollDraft) => void; onRemove: () => void }) {
  const colors = useColors();
  const field = [styles.field, { color: colors.foreground, backgroundColor: colors.background, borderColor: colors.border }];
  const setOption = (index: number, text: string) => onChange({ ...draft, options: draft.options.map((option, i) => (i === index ? text : option)) });
  return (
    <View style={[styles.box, { backgroundColor: colors.card, borderColor: colors.border }]}>
      <View style={styles.head}>
        <Text style={[styles.title, { color: colors.foreground }]}>Poll</Text>
        <Pressable onPress={onRemove} disabled={disabled} hitSlop={10} accessibilityRole="button" accessibilityLabel="Remove poll">
          <Ionicons name="trash-outline" size={19} color={colors.mutedForeground} />
        </Pressable>
      </View>
      <TextInput value={draft.question} onChangeText={(question) => onChange({ ...draft, question })} editable={!disabled} maxLength={MAX_POLL_QUESTION} multiline placeholder="Ask a question" accessibilityLabel="Poll question" placeholderTextColor={colors.mutedForeground} style={[field, styles.question]} />
      {draft.options.map((option, index) => (
        <View key={index} style={styles.optionRow}>
          <TextInput value={option} onChangeText={(text) => setOption(index, text)} editable={!disabled} maxLength={MAX_POLL_OPTION} placeholder={`Option ${index + 1}`} accessibilityLabel={`Option ${index + 1}`} placeholderTextColor={colors.mutedForeground} style={[field, { flex: 1 }]} />
          {draft.options.length > MIN_POLL_OPTIONS && (
            <Pressable onPress={() => onChange({ ...draft, options: draft.options.filter((_, i) => i !== index) })} disabled={disabled} hitSlop={8} accessibilityRole="button" accessibilityLabel={`Remove option ${index + 1}`}>
              <Ionicons name="close-circle" size={22} color={colors.mutedForeground} />
            </Pressable>
          )}
        </View>
      ))}
      {draft.options.length < MAX_POLL_OPTIONS && (
        <Pressable onPress={() => onChange({ ...draft, options: [...draft.options, ""] })} disabled={disabled} accessibilityRole="button" style={styles.add}>
          <Ionicons name="add" size={19} color={colors.primary} />
          <Text style={[styles.addText, { color: colors.primary }]}>Add option</Text>
        </Pressable>
      )}
      <Text style={[styles.hint, { color: colors.mutedForeground }]}>Close voting after</Text>
      <View style={styles.choices} accessibilityRole="radiogroup">
        {POLL_CLOSING_CHOICES.map(({ label, minutes }) => {
          const selected = draft.closesInMinutes === minutes;
          return (
            <Pressable key={label} onPress={() => onChange({ ...draft, closesInMinutes: minutes })} disabled={disabled} accessibilityRole="radio" accessibilityState={{ checked: selected }}
              style={[styles.choice, { borderColor: selected ? colors.primary : colors.border, backgroundColor: selected ? `${colors.primary}1a` : colors.background }]}>
              <Text style={{ color: selected ? colors.primary : colors.foreground, fontSize: 14, fontWeight: selected ? "700" : "500" }}>{label}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { borderWidth: 1, borderRadius: 14, padding: 14, gap: 10 },
  head: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  title: { fontSize: 15, fontWeight: "700" },
  field: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 15, minHeight: 44 },
  question: { fontWeight: "600" },
  optionRow: { flexDirection: "row", alignItems: "center", gap: 9 },
  add: { flexDirection: "row", alignItems: "center", gap: 5, minHeight: 40, alignSelf: "flex-start" },
  addText: { fontSize: 14, fontWeight: "700" },
  hint: { fontSize: 13 },
  choices: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  choice: { borderWidth: 1, borderRadius: 18, paddingHorizontal: 13, minHeight: 36, justifyContent: "center" },
});
