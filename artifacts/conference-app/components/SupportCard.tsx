import { Ionicons } from "@expo/vector-icons";
import React from "react";
import { Linking, Pressable, StyleSheet, Text, View } from "react-native";
import conferenceConfig from "@/conference.config";
import { useConferenceData } from "@/context/ConferenceDataContext";
import { useColors } from "@/hooks/useColors";

/**
 * "Join or renew membership" and "Donate to the PAC", set in the admin dashboard.
 * A button without an address is hidden, and with neither there is no card. The
 * links open in the browser; nothing is paid for in the app.
 */
export default function SupportCard({ compact = false }: { compact?: boolean }) {
  const colors = useColors();
  const { supportLinks } = useConferenceData();
  const org = conferenceConfig.organizationShortName;
  const items = [
    { url: supportLinks.membershipUrl, label: supportLinks.membershipButtonText || `Join or renew ${org} membership`, message: supportLinks.membershipMessage },
    { url: supportLinks.pacUrl, label: supportLinks.pacButtonText || `Donate to the ${org} PAC`, message: supportLinks.pacMessage },
  ].filter((item) => item.url);
  if (!items.length || (compact && !supportLinks.supportCardOnHome)) return null;
  return (
    <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }, compact && styles.compact]}>
      <Text accessibilityRole="header" style={[styles.title, { color: colors.foreground }]}>Support {org}</Text>
      {items.map((item, index) => (
        <View key={item.url} style={{ gap: 9 }}>
          {!compact && !!item.message && <Text style={[styles.message, { color: colors.mutedForeground }]}>{item.message}</Text>}
          <Pressable
            onPress={() => { Linking.openURL(item.url!).catch(() => {}); }}
            accessibilityRole="link"
            accessibilityHint="Opens in your browser"
            style={({ pressed }) => [styles.button, { borderColor: colors.primary, backgroundColor: index === 0 && !compact ? colors.primary : "transparent", opacity: pressed ? 0.8 : 1 }]}
          >
            <Text style={[styles.buttonText, { color: index === 0 && !compact ? "#fff" : colors.primary }]}>{item.label}</Text>
            <Ionicons name="open-outline" size={15} color={index === 0 && !compact ? "#fff" : colors.primary} />
          </Pressable>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 16, borderWidth: 1, padding: 16, gap: 14 },
  compact: { padding: 13, gap: 9 },
  title: { fontSize: 15, fontWeight: "700" },
  message: { fontSize: 14, lineHeight: 20 },
  button: { minHeight: 46, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, borderRadius: 12, borderWidth: 1.5, paddingHorizontal: 14, paddingVertical: 10 },
  buttonText: { fontSize: 15, fontWeight: "700", textAlign: "center", flexShrink: 1 },
});
