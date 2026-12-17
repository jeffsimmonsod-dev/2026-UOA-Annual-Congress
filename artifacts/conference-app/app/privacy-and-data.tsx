import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import React from "react";
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useBadge } from "@/context/BadgeContext";
import { useColors } from "@/hooks/useColors";
import event from "@event";

/**
 * More > Privacy and data (Release 2 spec 9): the approved deletion schedule
 * in plain words, how to delete your own details (spec 5.6), and the privacy
 * contact. Content comes from the event (events/<slug>/privacyAndData.ts).
 */
export default function PrivacyAndDataScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { badge } = useBadge();
  const content = event.content.privacyAndData;

  if (!content) return null;

  return (
    <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={[styles.container, { paddingBottom: insets.bottom + 32 }]}>
      <Text style={[styles.body, { color: colors.foreground }]}>{content.intro}</Text>

      <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
        {content.rows.map((row, i) => (
          <View
            key={row.what}
            style={[styles.row, i < content.rows.length - 1 && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border }]}
          >
            <Text style={[styles.what, { color: colors.foreground }]}>{row.what}</Text>
            <Text style={[styles.when, { color: colors.mutedForeground }]}>{row.when}</Text>
          </View>
        ))}
      </View>

      <Text style={[styles.heading, { color: colors.foreground }]}>Delete your own details</Text>
      <Text style={[styles.body, { color: colors.mutedForeground }]}>{content.howToDelete}</Text>
      {badge ? (
        <Pressable
          onPress={() => router.push("/badge/privacy")}
          accessibilityRole="button"
          style={({ pressed }) => [styles.button, { borderColor: colors.primary, opacity: pressed ? 0.8 : 1 }]}
        >
          <Ionicons name="shield-outline" size={18} color={colors.primary} />
          <Text style={[styles.buttonText, { color: colors.primary }]}>Open my privacy settings</Text>
        </Pressable>
      ) : null}

      <Text style={[styles.heading, { color: colors.foreground }]}>Copies and backups</Text>
      <Text style={[styles.body, { color: colors.mutedForeground }]}>{content.copies}</Text>
      <Text style={[styles.body, { color: colors.mutedForeground }]}>{content.backups}</Text>

      <Text style={[styles.heading, { color: colors.foreground }]}>Questions</Text>
      <Text style={[styles.body, { color: colors.mutedForeground }]}>
        Questions about privacy or your data:{" "}
        <Text style={{ color: colors.primary, fontWeight: "700" }} onPress={() => void Linking.openURL(`mailto:${content.contactEmail}`)} accessibilityRole="link">
          {content.contactEmail}
        </Text>
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 12 },
  body: { fontSize: 14, lineHeight: 21 },
  heading: { fontSize: 16, fontWeight: "700", marginTop: 8 },
  card: { borderWidth: 1, borderRadius: 16, overflow: "hidden" },
  row: { padding: 14, gap: 4 },
  what: { fontSize: 14, fontWeight: "700", lineHeight: 20 },
  when: { fontSize: 13, lineHeight: 19 },
  button: { flexDirection: "row", gap: 8, alignItems: "center", justifyContent: "center", borderWidth: 1.5, borderRadius: 12, paddingVertical: 12 },
  buttonText: { fontSize: 15, fontWeight: "700" },
});
