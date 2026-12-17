import { Redirect, router } from "expo-router";
import React, { useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useExhibitor } from "@/context/ExhibitorContext";
import { useColors } from "@/hooks/useColors";
import { ExhibitorApiError } from "@/services/exhibitor";
import { normalizeCode } from "@/utils/badgeCode";

/**
 * More > Exhibitor login (Release 2 spec 6.2): the company's 10-character
 * access code from UOA staff. Not the admin PIN; no admin powers. Any number
 * of the company's staff can sign in with the same code.
 */
export default function ExhibitorLoginScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { loaded, session, login, signedOutNotice, clearSignedOutNotice } = useExhibitor();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (loaded && session) return <Redirect href={session.agreementAccepted ? "/exhibitor" : "/exhibitor/agreement"} />;

  const submit = async () => {
    const normalized = normalizeCode(code, 10);
    if (!normalized) {
      setError("Exhibitor access codes are 10 letters and numbers, like ABCDE-23456.");
      return;
    }
    setBusy(true);
    setError(null);
    clearSignedOutNotice();
    try {
      const next = await login(normalized);
      router.replace(next.agreementAccepted ? "/exhibitor" : "/exhibitor/agreement");
    } catch (err) {
      setError(err instanceof ExhibitorApiError ? err.message : "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView keyboardShouldPersistTaps="handled" style={{ backgroundColor: colors.background }} contentContainerStyle={[styles.container, { paddingBottom: insets.bottom + 32 }]}>
      <Text style={[styles.body, { color: colors.mutedForeground }]}>
        For exhibitor staff: sign in with your company's access code from UOA to scan attendee badges and collect leads.
      </Text>
      {signedOutNotice ? (
        <View style={[styles.note, { backgroundColor: "#f59e0b15", borderColor: "#f59e0b40" }]}>
          <Text style={[styles.noteText, { color: colors.foreground }]}>You were signed out: {signedOutNotice}</Text>
        </View>
      ) : null}
      <Text style={[styles.label, { color: colors.foreground }]}>Company access code</Text>
      <TextInput
        value={code}
        onChangeText={setCode}
        placeholder="ABCDE-23456"
        placeholderTextColor={colors.mutedForeground}
        autoCapitalize="characters"
        autoCorrect={false}
        autoComplete="off"
        maxLength={14}
        onSubmitEditing={() => void submit()}
        returnKeyType="go"
        accessibilityLabel="Company access code"
        style={[styles.input, { color: colors.foreground, borderColor: colors.border, backgroundColor: colors.card }]}
      />
      {error ? <Text style={[styles.error, { color: "#dc2626" }]}>{error}</Text> : null}
      <Pressable
        onPress={() => void submit()}
        disabled={busy}
        accessibilityRole="button"
        style={({ pressed }) => [styles.primaryButton, { backgroundColor: colors.primary, opacity: pressed || busy ? 0.8 : 1 }]}
      >
        {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryButtonText}>Sign in</Text>}
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 12 },
  body: { fontSize: 14, lineHeight: 21 },
  note: { borderWidth: 1, borderRadius: 12, padding: 12 },
  noteText: { fontSize: 14, lineHeight: 20 },
  label: { fontSize: 14, fontWeight: "600" },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontSize: 22, letterSpacing: 3, textAlign: "center", fontWeight: "700" },
  error: { fontSize: 14, lineHeight: 20 },
  primaryButton: { borderRadius: 14, paddingVertical: 14, alignItems: "center" },
  primaryButtonText: { color: "#fff", fontSize: 16, fontWeight: "700" },
});
