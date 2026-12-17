import React, { useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useColors } from "@/hooks/useColors";
import { RATING_OPTIONS, type LeadRating } from "@/utils/leadQueue";

const RATING_COLORS: Record<LeadRating, string> = { hot: "#dc2626", warm: "#f59e0b", cold: "#0ea5e9" };

/** One-line note and Hot / Warm / Cold rating for a lead (Release 2 spec 6.3). */
export default function LeadEditor({
  initialNote,
  initialRating,
  saveLabel,
  onSave,
}: {
  initialNote: string | null;
  initialRating: LeadRating | null;
  saveLabel: string;
  onSave: (note: string | null, rating: LeadRating | null) => Promise<void>;
}) {
  const colors = useColors();
  const [note, setNote] = useState(initialNote ?? "");
  const [rating, setRating] = useState<LeadRating | null>(initialRating);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <View style={{ gap: 10 }}>
      <Text style={[styles.label, { color: colors.foreground }]}>Rating</Text>
      <View style={styles.ratings} accessibilityRole="radiogroup">
        {RATING_OPTIONS.map((r) => {
          const selected = rating === r.value;
          const c = RATING_COLORS[r.value];
          return (
            <Pressable
              key={r.value}
              onPress={() => setRating(selected ? null : r.value)}
              accessibilityRole="radio"
              accessibilityState={{ checked: selected }}
              style={[styles.rating, { borderColor: c, backgroundColor: selected ? c : c + "15" }]}
            >
              <Text style={[styles.ratingText, { color: selected ? "#fff" : c }]}>{r.label}</Text>
            </Pressable>
          );
        })}
      </View>
      <Text style={[styles.label, { color: colors.foreground }]}>Note</Text>
      <TextInput
        value={note}
        onChangeText={setNote}
        placeholder="For example: wants a demo in July"
        placeholderTextColor={colors.mutedForeground}
        maxLength={500}
        accessibilityLabel="Note"
        style={[styles.input, { color: colors.foreground, borderColor: colors.border, backgroundColor: colors.card }]}
      />
      {error ? <Text style={{ color: "#dc2626", fontSize: 13 }}>{error}</Text> : null}
      <Pressable
        onPress={async () => {
          setBusy(true);
          setError(null);
          try {
            await onSave(note.trim() ? note.trim() : null, rating);
          } catch (err) {
            setError(err instanceof Error ? err.message : "Couldn't save. Please try again.");
          } finally {
            setBusy(false);
          }
        }}
        disabled={busy}
        accessibilityRole="button"
        style={({ pressed }) => [styles.save, { backgroundColor: colors.primary, opacity: pressed || busy ? 0.8 : 1 }]}
      >
        {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.saveText}>{saveLabel}</Text>}
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  label: { fontSize: 13, fontWeight: "600" },
  ratings: { flexDirection: "row", gap: 8 },
  rating: { flex: 1, alignItems: "center", paddingVertical: 10, borderRadius: 10, borderWidth: 1.5 },
  ratingText: { fontSize: 14, fontWeight: "700" },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 15 },
  save: { borderRadius: 12, paddingVertical: 13, alignItems: "center" },
  saveText: { color: "#fff", fontSize: 15, fontWeight: "700" },
});
