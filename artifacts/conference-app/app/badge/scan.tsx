import { Redirect, router } from "expo-router";
import React, { useCallback, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import PersonCard from "@/components/PersonCard";
import QrScanner from "@/components/QrScanner";
import conferenceConfig from "@/conference.config";
import { useBadge } from "@/context/BadgeContext";
import { useColors } from "@/hooks/useColors";
import { BadgeApiError, scanAttendee } from "@/services/badge";
import { parseScannedCode, scanProblemMessage } from "@/utils/badgeCode";
import type { SharedCard } from "@/utils/privacy";

/**
 * Scan someone (Release 2 spec 4.4): scan another attendee's badge or My QR
 * and see what they share. The server applies their privacy level.
 */
export default function ScanSomeoneScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { loaded, badge, withToken } = useBadge();
  const [busy, setBusy] = useState(false);
  const [card, setCard] = useState<SharedCard | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [boothHint, setBoothHint] = useState(false);

  const onScan = useCallback(
    async (data: string) => {
      const parsed = parseScannedCode(data, conferenceConfig.conferenceId, conferenceConfig.qrBoothPrefix);
      setBoothHint(parsed.kind === "booth");
      if (parsed.kind !== "badge") {
        setMessage(scanProblemMessage(parsed.kind));
        return;
      }
      setBusy(true);
      setMessage(null);
      try {
        setCard(await withToken((t) => scanAttendee(t, parsed.payload)));
      } catch (err) {
        setMessage(err instanceof BadgeApiError ? err.message : "Something went wrong. Please try again.");
      } finally {
        setBusy(false);
      }
    },
    [withToken],
  );

  if (loaded && !badge) return <Redirect href="/badge/claim" />;

  return (
    <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={[styles.container, { paddingBottom: insets.bottom + 32 }]}>
      {card ? (
        <>
          <PersonCard card={card} />
          <Pressable
            onPress={() => setCard(null)}
            accessibilityRole="button"
            style={({ pressed }) => [styles.primaryButton, { backgroundColor: colors.primary, opacity: pressed ? 0.8 : 1 }]}
          >
            <Text style={styles.primaryButtonText}>Scan another person</Text>
          </Pressable>
        </>
      ) : (
        <>
          {message ? (
            <View accessibilityLiveRegion="polite" style={[styles.message, { backgroundColor: "#ef444415", borderColor: "#ef444440" }]}>
              <Text style={[styles.messageText, { color: colors.foreground }]}>{message}</Text>
              {boothHint ? (
                <Pressable onPress={() => router.replace({ pathname: "/exhibit-hall", params: { scan: "true" } })} accessibilityRole="button">
                  <Text style={[styles.link, { color: colors.primary }]}>Open the booth scanner</Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}
          <QrScanner onScan={(d) => void onScan(d)} paused={busy} hint={busy ? "Looking them up…" : "Point your camera at an attendee's badge or their My QR"} />
          {busy ? <ActivityIndicator color={colors.primary} /> : null}
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 14 },
  message: { borderWidth: 1, borderRadius: 12, padding: 12, gap: 6 },
  messageText: { fontSize: 14, lineHeight: 20 },
  link: { fontSize: 15, fontWeight: "700" },
  primaryButton: { borderRadius: 14, paddingVertical: 14, alignItems: "center" },
  primaryButtonText: { color: "#fff", fontSize: 16, fontWeight: "700" },
});
