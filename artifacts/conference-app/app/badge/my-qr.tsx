import { Redirect, router } from "expo-router";
import React from "react";
import { Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import QrCode from "@/components/QrCode";
import { useBadge } from "@/context/BadgeContext";
import { useColors } from "@/hooks/useColors";
import { levelInWords } from "@/utils/privacy";

/**
 * My QR (Release 2 spec 4.3). Drawn on the phone from the cached badge
 * record, so it works with no connection (spec 3.6 point 8). The QR holds
 * only UOA1:<event>:<code>, no personal data.
 */
export default function MyQrScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const { loaded, badge } = useBadge();

  if (loaded && !badge) return <Redirect href="/badge/claim" />;
  if (!badge) return null;
  const { me } = badge;
  const size = Math.min(width - 64, 320);
  const name = `${me.firstName} ${me.lastName}`.trim();

  return (
    <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={[styles.container, { paddingBottom: insets.bottom + 32 }]}>
      <View style={[styles.qrCard, { backgroundColor: "#ffffff", borderColor: colors.border }]}>
        <QrCode value={me.qrPayload} size={size} accessibilityLabel={`QR code for ${name}`} />
        <Text style={styles.code} accessibilityLabel={`Badge code ${me.badgeCode.split("").join(" ")}`}>
          {me.badgeCode}
        </Text>
      </View>
      <Text style={[styles.name, { color: colors.foreground }]}>
        {name}
        {me.credentials ? `, ${me.credentials}` : ""}
      </Text>
      {[me.practice, me.city].filter(Boolean).length ? (
        <Text style={[styles.sub, { color: colors.mutedForeground }]}>{[me.practice, me.city].filter(Boolean).join(" · ")}</Text>
      ) : null}
      <Pressable
        onPress={() => router.push("/badge/privacy")}
        accessibilityRole="button"
        accessibilityLabel={`Privacy: ${levelInWords(me.privacyLevel)}. Change`}
        style={[styles.level, { backgroundColor: colors.primary + "12", borderColor: colors.primary + "30" }]}
      >
        <Text style={[styles.levelText, { color: colors.foreground }]}>{levelInWords(me.privacyLevel)}</Text>
        <Text style={[styles.change, { color: colors.primary }]}>Change</Text>
      </Pressable>
      <Text style={[styles.note, { color: colors.mutedForeground }]}>
        Let attendees and exhibitors scan this to see what you share. It works without a connection.
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 12, alignItems: "center" },
  qrCard: { padding: 16, borderRadius: 20, borderWidth: 1, alignItems: "center", gap: 10 },
  code: { fontSize: 24, fontWeight: "800", letterSpacing: 3, color: "#111827", fontVariant: ["tabular-nums"] },
  name: { fontSize: 22, fontWeight: "800", textAlign: "center", marginTop: 6 },
  sub: { fontSize: 14, textAlign: "center" },
  level: { flexDirection: "row", alignItems: "center", gap: 12, borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 10, alignSelf: "stretch" },
  levelText: { flex: 1, fontSize: 14 },
  change: { fontSize: 14, fontWeight: "700" },
  note: { fontSize: 13, textAlign: "center", lineHeight: 19, paddingHorizontal: 8 },
});
