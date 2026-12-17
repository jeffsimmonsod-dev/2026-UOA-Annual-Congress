import { Redirect, router } from "expo-router";
import React, { useCallback, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import LeadEditor from "@/components/LeadEditor";
import QrScanner from "@/components/QrScanner";
import conferenceConfig from "@/conference.config";
import { useExhibitor } from "@/context/ExhibitorContext";
import { useColors } from "@/hooks/useColors";
import { ExhibitorApiError, submitLead, updateLead, type LeadScanResult } from "@/services/exhibitor";
import { parseScannedCode, scanProblemMessage } from "@/utils/badgeCode";
import { cardLines } from "@/utils/privacy";

/**
 * Scan a lead (Release 2 spec 6.3). The server applies the attendee's
 * privacy level and saves a snapshot of exactly what they share, for this
 * company only; Hidden attendees produce no lead. Then add a note and a
 * rating. Offline, the scan waits on this phone and is sent when back
 * (the level is applied when it arrives at the server).
 */
type State =
  | { kind: "scanning" }
  | { kind: "sending" }
  | { kind: "result"; result: LeadScanResult }
  | { kind: "queued"; payload: string; queuedAt: number };

export default function ScanLeadScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { loaded, session, withToken, queue, pendingCount } = useExhibitor();
  const [state, setState] = useState<State>({ kind: "scanning" });
  const [message, setMessage] = useState<string | null>(null);

  const onScan = useCallback(
    async (data: string) => {
      const parsed = parseScannedCode(data, conferenceConfig.conferenceId, conferenceConfig.qrBoothPrefix);
      if (parsed.kind !== "badge") {
        setMessage(scanProblemMessage(parsed.kind));
        return;
      }
      setMessage(null);
      setState({ kind: "sending" });
      try {
        const result = await withToken((t) => submitLead(t, { code: parsed.payload }));
        setState({ kind: "result", result });
      } catch (err) {
        if (err instanceof ExhibitorApiError && (err.offline || err.status >= 500)) {
          const queuedAt = Date.now();
          await queue({ payload: parsed.payload, note: null, rating: null, queuedAt });
          setState({ kind: "queued", payload: parsed.payload, queuedAt });
          return;
        }
        setMessage(err instanceof ExhibitorApiError ? err.message : "Something went wrong. Please try again.");
        setState({ kind: "scanning" });
        if (err instanceof ExhibitorApiError && err.code === "agreement_required") router.replace("/exhibitor/agreement");
      }
    },
    [queue, withToken],
  );

  if (loaded && !session) return <Redirect href="/exhibitor/login" />;
  if (session && !session.agreementAccepted) return <Redirect href="/exhibitor/agreement" />;

  const again = () => {
    setState({ kind: "scanning" });
    setMessage(null);
  };

  return (
    <ScrollView keyboardShouldPersistTaps="handled" style={{ backgroundColor: colors.background }} contentContainerStyle={[styles.container, { paddingBottom: insets.bottom + 32 }]}>
      {state.kind === "result" ? (
        state.result.saved ? (
          <>
            <LeadCardView result={state.result} />
            <LeadEditor
              key={state.result.lead.id}
              initialNote={state.result.lead.note}
              initialRating={state.result.lead.rating}
              saveLabel="Save note and rating"
              onSave={async (note, rating) => {
                const leadId = state.result.saved ? state.result.lead.id : null;
                if (leadId === null) return;
                await withToken((t) => updateLead(t, leadId, { note, rating }));
                again();
              }}
            />
            <AgainButton onPress={again} label="Skip, scan the next person" />
          </>
        ) : (
          <>
            <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
              <Text style={[styles.cardTitle, { color: colors.foreground }]}>This attendee is not sharing.</Text>
              <Text style={[styles.small, { color: colors.mutedForeground }]}>Nothing was saved.</Text>
            </View>
            <AgainButton onPress={again} label="Scan the next person" primary />
          </>
        )
      ) : state.kind === "queued" ? (
        <>
          <View style={[styles.card, { backgroundColor: "#f59e0b15", borderColor: "#f59e0b40" }]}>
            <Text style={[styles.cardTitle, { color: colors.foreground }]}>Saved offline</Text>
            <Text style={[styles.small, { color: colors.mutedForeground }]}>
              No connection right now. This scan is waiting on this phone ({pendingCount} waiting) and is sent automatically when you're back online. What the attendee shares is applied then.
            </Text>
          </View>
          <LeadEditor
            initialNote={null}
            initialRating={null}
            saveLabel="Save note and rating"
            onSave={async (note, rating) => {
              await queue({ payload: state.payload, note, rating, queuedAt: state.queuedAt });
              again();
            }}
          />
          <AgainButton onPress={again} label="Skip, scan the next person" />
        </>
      ) : (
        <>
          {message ? (
            <View accessibilityLiveRegion="polite" style={[styles.card, { backgroundColor: "#ef444415", borderColor: "#ef444440" }]}>
              <Text style={[styles.small, { color: colors.foreground }]}>{message}</Text>
            </View>
          ) : null}
          <QrScanner
            onScan={(d) => void onScan(d)}
            paused={state.kind === "sending"}
            hint={state.kind === "sending" ? "Saving…" : "Point your camera at the attendee's badge or their My QR"}
          />
          {state.kind === "sending" ? <ActivityIndicator color={colors.primary} /> : null}
        </>
      )}
    </ScrollView>
  );
}

function LeadCardView({ result }: { result: Extract<LeadScanResult, { saved: true }> }) {
  const colors = useColors();
  const view = cardLines(result.card);
  return (
    <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
      <Text style={[styles.saved, { color: "#16a34a" }]}>Lead saved</Text>
      <Text style={[styles.cardTitle, { color: colors.foreground }]}>{view.title}</Text>
      {view.lines.map((l) => (
        <Text key={l} style={[styles.small, { color: colors.mutedForeground }]}>
          {l}
        </Text>
      ))}
      {view.email ? <Text style={[styles.small, { color: colors.foreground }]}>{view.email}</Text> : null}
      {view.phone ? <Text style={[styles.small, { color: colors.foreground }]}>{view.phone}</Text> : null}
      {!view.email && !view.phone ? (
        <Text style={[styles.small, { color: colors.mutedForeground }]}>This attendee shares name, practice and city only.</Text>
      ) : null}
    </View>
  );
}

function AgainButton({ onPress, label, primary }: { onPress: () => void; label: string; primary?: boolean }) {
  const colors = useColors();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => [
        styles.again,
        primary ? { backgroundColor: colors.primary, borderColor: colors.primary } : { borderColor: colors.border },
        pressed && { opacity: 0.8 },
      ]}
    >
      <Text style={[styles.againText, { color: primary ? "#fff" : colors.foreground }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 14 },
  card: { borderWidth: 1, borderRadius: 16, padding: 16, gap: 4 },
  saved: { fontSize: 13, fontWeight: "800", textTransform: "uppercase", letterSpacing: 0.6 },
  cardTitle: { fontSize: 19, fontWeight: "800" },
  small: { fontSize: 14, lineHeight: 20 },
  again: { borderWidth: 1, borderRadius: 14, paddingVertical: 13, alignItems: "center" },
  againText: { fontSize: 15, fontWeight: "700" },
});
