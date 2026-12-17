import { Ionicons } from "@expo/vector-icons";
import React, { useState } from "react";
import { Linking, Pressable, Share, StyleSheet, Text, View } from "react-native";
import { useColors } from "@/hooks/useColors";
import { saveToMyPeople } from "@/services/myPeople";
import { shareText, snapshot } from "@/utils/myPeople";
import { cardLines, type SharedCard } from "@/utils/privacy";

/**
 * A person's card, showing only what their privacy level allows (Release 2
 * spec 4.4): Name only = name, practice, city; Full = adds email and phone;
 * Hidden = "This person is not sharing their details." The server already
 * filtered the fields; cardLines() also never shows email/phone for Name only.
 *
 * "Save to My People" keeps a snapshot on this phone only (no contacts
 * permission). Email and phone can be opened, or shared/copied with the
 * system share sheet.
 */
export default function PersonCard({ card, onSaved }: { card: SharedCard; onSaved?: () => void }) {
  const colors = useColors();
  const view = cardLines(card);
  const [saved, setSaved] = useState(false);

  if (!view.sharing || !card.sharing) {
    return (
      <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
        <Ionicons name="eye-off-outline" size={28} color={colors.mutedForeground} />
        <Text style={[styles.hiddenText, { color: colors.foreground }]}>{view.title}</Text>
      </View>
    );
  }

  const save = async () => {
    await saveToMyPeople(snapshot(card, Date.now()));
    setSaved(true);
    onSaved?.();
  };

  return (
    <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
      <Text style={[styles.name, { color: colors.foreground }]}>{view.title}</Text>
      {view.lines.map((line) => (
        <Text key={line} style={[styles.line, { color: colors.mutedForeground }]}>
          {line}
        </Text>
      ))}
      {view.email ? (
        <Pressable onPress={() => void Linking.openURL(`mailto:${view.email}`)} accessibilityRole="link" style={styles.contact}>
          <Ionicons name="mail-outline" size={16} color={colors.primary} />
          <Text style={[styles.contactText, { color: colors.primary }]}>{view.email}</Text>
        </Pressable>
      ) : null}
      {view.phone ? (
        <Pressable onPress={() => void Linking.openURL(`tel:${view.phone}`)} accessibilityRole="link" style={styles.contact}>
          <Ionicons name="call-outline" size={16} color={colors.primary} />
          <Text style={[styles.contactText, { color: colors.primary }]}>{view.phone}</Text>
        </Pressable>
      ) : null}
      <View style={styles.actions}>
        <Pressable
          onPress={() => void save()}
          disabled={saved}
          accessibilityRole="button"
          style={({ pressed }) => [styles.action, { backgroundColor: colors.primary, opacity: pressed || saved ? 0.7 : 1 }]}
        >
          <Ionicons name={saved ? "checkmark" : "person-add-outline"} size={16} color="#fff" />
          <Text style={styles.actionText}>{saved ? "Saved to My People" : "Save to My People"}</Text>
        </Pressable>
        {view.email || view.phone ? (
          <Pressable
            onPress={() => void Share.share({ message: shareText(snapshot(card, Date.now())) })}
            accessibilityRole="button"
            accessibilityLabel="Share or copy contact details"
            style={({ pressed }) => [styles.action, { backgroundColor: colors.muted, opacity: pressed ? 0.7 : 1 }]}
          >
            <Ionicons name="share-outline" size={16} color={colors.foreground} />
            <Text style={[styles.actionText, { color: colors.foreground }]}>Share</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: 16, padding: 16, gap: 6, alignItems: "flex-start" },
  hiddenText: { fontSize: 15, fontWeight: "600" },
  name: { fontSize: 20, fontWeight: "800" },
  line: { fontSize: 14 },
  contact: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 4 },
  contactText: { fontSize: 15, fontWeight: "600" },
  actions: { flexDirection: "row", gap: 10, marginTop: 8, flexWrap: "wrap" },
  action: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 12 },
  actionText: { color: "#fff", fontWeight: "700", fontSize: 14 },
});
