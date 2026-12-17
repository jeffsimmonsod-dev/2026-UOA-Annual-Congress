import { router } from "expo-router";
import React, { useCallback, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import ActionRow from "@/components/ActionRow";
import QrScanner from "@/components/QrScanner";
import conferenceConfig from "@/conference.config";
import { useBadge } from "@/context/BadgeContext";
import { useColors } from "@/hooks/useColors";
import { BadgeApiError, lookupBadge } from "@/services/badge";
import { normalizeCode, parseScannedCode, scanProblemMessage } from "@/utils/badgeCode";

/**
 * Claim your badge (Release 2 spec 3.6): scan the QR on the printed badge or
 * type the code under it; "Hi, <name>. Is this you?"; then the privacy step.
 * One badge, one phone: a claimed badge can only be reset at the desk.
 */
type Step = { kind: "scan" } | { kind: "checking" } | { kind: "confirm"; code: string; firstName: string; lastName: string } | { kind: "claiming"; code: string; firstName: string; lastName: string };

export default function ClaimBadgeScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { badge, claim } = useBadge();
  const [step, setStep] = useState<Step>({ kind: "scan" });
  const [typing, setTyping] = useState(false);
  const [typed, setTyped] = useState("");
  const [message, setMessage] = useState<string | null>(null);

  const check = useCallback(async (code: string) => {
    setMessage(null);
    setStep({ kind: "checking" });
    try {
      const person = await lookupBadge(code);
      setStep({ kind: "confirm", code, firstName: person.firstName, lastName: person.lastName });
    } catch (err) {
      setMessage(err instanceof BadgeApiError ? err.message : "Something went wrong. Please try again.");
      setStep({ kind: "scan" });
    }
  }, []);

  const onScan = useCallback(
    (data: string) => {
      const parsed = parseScannedCode(data, conferenceConfig.conferenceId, conferenceConfig.qrBoothPrefix);
      if (parsed.kind !== "badge") {
        setMessage(scanProblemMessage(parsed.kind));
        return;
      }
      void check(parsed.payload);
    },
    [check],
  );

  const submitTyped = () => {
    const code = normalizeCode(typed);
    if (!code) {
      setMessage("Badge codes are 8 letters and numbers, like ABCD-2345. Check the code under the QR on your badge.");
      return;
    }
    void check(code);
  };

  const confirm = async () => {
    if (step.kind !== "confirm") return;
    setStep({ ...step, kind: "claiming" });
    try {
      await claim(step.code);
      router.replace({ pathname: "/badge/privacy", params: { step: "consent" } });
    } catch (err) {
      setMessage(err instanceof BadgeApiError ? err.message : "Something went wrong. Please try again.");
      setStep({ kind: "scan" });
    }
  };

  if (badge) {
    return (
      <ScrollView contentContainerStyle={[styles.container, { paddingBottom: insets.bottom + 24 }]} style={{ backgroundColor: colors.background }}>
        <Text style={[styles.title, { color: colors.foreground }]}>Your badge is already claimed on this phone</Text>
        <ActionRow icon="qr-code-outline" title="Show my QR" onPress={() => router.replace("/badge/my-qr")} primary />
      </ScrollView>
    );
  }

  if (step.kind === "confirm" || step.kind === "claiming") {
    const busy = step.kind === "claiming";
    return (
      <ScrollView contentContainerStyle={[styles.container, { paddingBottom: insets.bottom + 24 }]} style={{ backgroundColor: colors.background }}>
        <Text style={[styles.title, { color: colors.foreground }]}>
          Hi, {`${step.firstName} ${step.lastName}`.trim()}. Is this you?
        </Text>
        <Text style={[styles.body, { color: colors.mutedForeground }]}>
          A badge can be claimed on one phone only. If this isn't you, tap Not me and ask the registration desk.
        </Text>
        <Pressable
          onPress={() => void confirm()}
          disabled={busy}
          accessibilityRole="button"
          style={({ pressed }) => [styles.primaryButton, { backgroundColor: colors.primary, opacity: pressed || busy ? 0.8 : 1 }]}
        >
          {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryButtonText}>Yes, this is me</Text>}
        </Pressable>
        <Pressable
          onPress={() => {
            setStep({ kind: "scan" });
            setMessage(null);
          }}
          disabled={busy}
          accessibilityRole="button"
          style={[styles.secondaryButton, { borderColor: colors.border }]}
        >
          <Text style={[styles.secondaryButtonText, { color: colors.foreground }]}>Not me</Text>
        </Pressable>
      </ScrollView>
    );
  }

  const checking = step.kind === "checking";
  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={[styles.container, { paddingBottom: insets.bottom + 24 }]}
      style={{ backgroundColor: colors.background }}
    >
      <Text style={[styles.body, { color: colors.mutedForeground }]}>
        Scan the QR code on your printed badge. Your phone then knows who you are, so you can show your QR and choose your privacy.
      </Text>
      {message ? (
        <View accessibilityLiveRegion="polite" style={[styles.message, { backgroundColor: "#ef444415", borderColor: "#ef444440" }]}>
          <Text style={[styles.messageText, { color: colors.foreground }]}>{message}</Text>
        </View>
      ) : null}
      {typing ? (
        <View style={{ gap: 10 }}>
          <Text style={[styles.label, { color: colors.foreground }]}>Badge code (under the QR on your badge)</Text>
          <TextInput
            value={typed}
            onChangeText={setTyped}
            placeholder="ABCD-2345"
            placeholderTextColor={colors.mutedForeground}
            autoCapitalize="characters"
            autoCorrect={false}
            autoComplete="off"
            maxLength={12}
            onSubmitEditing={submitTyped}
            returnKeyType="go"
            accessibilityLabel="Badge code"
            style={[styles.input, { color: colors.foreground, borderColor: colors.border, backgroundColor: colors.card }]}
          />
          <Pressable
            onPress={submitTyped}
            disabled={checking}
            accessibilityRole="button"
            style={({ pressed }) => [styles.primaryButton, { backgroundColor: colors.primary, opacity: pressed || checking ? 0.8 : 1 }]}
          >
            {checking ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryButtonText}>Check code</Text>}
          </Pressable>
          <Pressable onPress={() => setTyping(false)} accessibilityRole="button" style={styles.linkButton}>
            <Text style={[styles.link, { color: colors.primary }]}>Scan the QR instead</Text>
          </Pressable>
        </View>
      ) : (
        <QrScanner onScan={onScan} paused={checking} hint={checking ? "Checking…" : "Point your camera at the QR code on your badge"}>
          <Pressable onPress={() => setTyping(true)} accessibilityRole="button" style={styles.linkButton}>
            <Text style={[styles.link, { color: colors.primary }]}>Can't scan? Type your code</Text>
          </Pressable>
        </QrScanner>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 14 },
  title: { fontSize: 22, fontWeight: "800", letterSpacing: -0.3 },
  body: { fontSize: 14, lineHeight: 21 },
  label: { fontSize: 14, fontWeight: "600" },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontSize: 22, letterSpacing: 3, textAlign: "center", fontWeight: "700" },
  message: { borderWidth: 1, borderRadius: 12, padding: 12 },
  messageText: { fontSize: 14, lineHeight: 20 },
  primaryButton: { borderRadius: 14, paddingVertical: 14, alignItems: "center" },
  primaryButtonText: { color: "#fff", fontSize: 16, fontWeight: "700" },
  secondaryButton: { borderRadius: 14, paddingVertical: 14, alignItems: "center", borderWidth: 1 },
  secondaryButtonText: { fontSize: 16, fontWeight: "600" },
  linkButton: { alignSelf: "center", paddingVertical: 8 },
  link: { fontSize: 15, fontWeight: "600" },
});
