import { Redirect, router, useLocalSearchParams } from "expo-router";
import React, { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import PrivacySelector from "@/components/PrivacySelector";
import { useBadge } from "@/context/BadgeContext";
import { useColors } from "@/hooks/useColors";
import { BadgeApiError } from "@/services/badge";
import { levelInWords, type PrivacyLevel } from "@/utils/privacy";

/**
 * Privacy (Release 2 spec 5.2, 5.4, 5.6).
 * - After claiming (?step=consent): the consent text and the level choice;
 *   claiming is complete only after this is saved.
 * - Later: change the level, edit practice/city/phone/email, or Delete my
 *   details (Hidden + clears email, phone, practice and city; name stays).
 */
type ProfileKey = "practice" | "city" | "phone" | "email";
const PROFILE_FIELDS: Array<{ key: ProfileKey; label: string; keyboard?: "email-address" | "phone-pad" }> = [
  { key: "practice", label: "Practice" },
  { key: "city", label: "City" },
  { key: "phone", label: "Phone", keyboard: "phone-pad" },
  { key: "email", label: "Email", keyboard: "email-address" },
];

export default function PrivacyScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ step?: string }>();
  const consentStep = params.step === "consent";
  const { loaded, badge, setPrivacy, updateProfile, deleteDetails } = useBadge();
  const me = badge?.me;

  const [level, setLevel] = useState<PrivacyLevel>(me?.privacyLevel ?? "name");
  const [fields, setFields] = useState<Record<ProfileKey, string>>({ practice: "", city: "", phone: "", email: "" });
  const [busy, setBusy] = useState<null | "level" | "profile" | "delete">(null);
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (!me) return;
    setLevel(me.privacyLevel);
    setFields({ practice: me.practice ?? "", city: me.city ?? "", phone: me.phone ?? "", email: me.email ?? "" });
    // Only when the record itself changes (after a save or refresh).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me?.privacyLevel, me?.practice, me?.city, me?.phone, me?.email]);

  if (loaded && !badge) return <Redirect href="/badge/claim" />;
  if (!me) return null;

  const run = async (kind: "level" | "profile" | "delete", fn: () => Promise<unknown>, done: string) => {
    setBusy(kind);
    setNotice(null);
    try {
      await fn();
      setNotice({ text: done });
      return true;
    } catch (err) {
      setNotice({ text: err instanceof BadgeApiError ? err.message : "Something went wrong. Please try again.", error: true });
      return false;
    } finally {
      setBusy(null);
    }
  };

  const saveLevel = async () => {
    const ok = await run("level", () => setPrivacy(level), "Saved. " + levelInWords(level) + ".");
    if (ok && consentStep) router.replace("/badge/my-qr");
  };

  const changedFields = PROFILE_FIELDS.filter((f) => (fields[f.key] ?? "").trim() !== (me[f.key] ?? "").trim());
  const saveFields = () =>
    run(
      "profile",
      () => updateProfile(Object.fromEntries(changedFields.map((f) => [f.key, fields[f.key].trim()]))),
      "Your details are saved.",
    );

  const doDelete = async () => {
    const ok = await run("delete", deleteDetails, "Done. You are now Hidden, and your email, phone, practice and city are cleared.");
    if (ok) setConfirmDelete(false);
  };

  const levelChanged = level !== me.privacyLevel || !me.privacyConfirmed;

  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={[styles.container, { paddingBottom: insets.bottom + 32 }]}
    >
      {consentStep ? (
        <Text style={[styles.intro, { color: colors.mutedForeground }]}>
          Welcome, {me.firstName}. One last step before your badge is ready.
        </Text>
      ) : null}

      <PrivacySelector value={level} onChange={setLevel} />

      <Pressable
        onPress={() => void saveLevel()}
        disabled={busy !== null || (!consentStep && !levelChanged)}
        accessibilityRole="button"
        style={({ pressed }) => [
          styles.primaryButton,
          { backgroundColor: colors.primary, opacity: pressed || busy !== null || (!consentStep && !levelChanged) ? 0.6 : 1 },
        ]}
      >
        {busy === "level" ? (
          <ActivityIndicator color="#fff" />
        ) : (
          <Text style={styles.primaryButtonText}>{consentStep ? "Save and finish" : "Save my choice"}</Text>
        )}
      </Pressable>

      {notice ? (
        <View
          accessibilityLiveRegion="polite"
          style={[styles.notice, { backgroundColor: notice.error ? "#ef444415" : colors.primary + "12", borderColor: notice.error ? "#ef444440" : colors.primary + "30" }]}
        >
          <Text style={[styles.noticeText, { color: colors.foreground }]}>{notice.text}</Text>
        </View>
      ) : null}

      {!consentStep ? (
        <>
          <View style={[styles.section, { borderColor: colors.border, backgroundColor: colors.card }]}>
            <Text style={[styles.sectionTitle, { color: colors.foreground }]}>My details</Text>
            <Text style={[styles.small, { color: colors.mutedForeground }]}>
              Name: {`${me.firstName} ${me.lastName}`.trim()}. Your name comes from registration; ask the registration desk to fix a typo.
            </Text>
            {PROFILE_FIELDS.map((f) => (
              <View key={f.key} style={{ gap: 4 }}>
                <Text style={[styles.label, { color: colors.foreground }]}>{f.label}</Text>
                <TextInput
                  value={fields[f.key]}
                  onChangeText={(v) => setFields((prev) => ({ ...prev, [f.key]: v }))}
                  keyboardType={f.keyboard ?? "default"}
                  autoCapitalize={f.key === "email" ? "none" : "words"}
                  autoCorrect={false}
                  accessibilityLabel={f.label}
                  style={[styles.input, { color: colors.foreground, borderColor: colors.border, backgroundColor: colors.background }]}
                />
              </View>
            ))}
            <Text style={[styles.small, { color: colors.mutedForeground }]}>
              Email and phone are shown to others only if you choose Full profile.
            </Text>
            <Pressable
              onPress={() => void saveFields()}
              disabled={busy !== null || changedFields.length === 0}
              accessibilityRole="button"
              style={({ pressed }) => [
                styles.secondaryButton,
                { borderColor: colors.primary, opacity: pressed || busy !== null || changedFields.length === 0 ? 0.5 : 1 },
              ]}
            >
              {busy === "profile" ? <ActivityIndicator color={colors.primary} /> : <Text style={[styles.secondaryButtonText, { color: colors.primary }]}>Save my details</Text>}
            </Pressable>
          </View>

          <View style={[styles.section, { borderColor: "#ef444440", backgroundColor: colors.card }]}>
            <Text style={[styles.sectionTitle, { color: colors.foreground }]}>Delete my details</Text>
            <Text style={[styles.small, { color: colors.mutedForeground }]}>
              Sets you to Hidden and clears your email, phone, practice and city. Your name stays so your badge still works.
              Copies exhibitors already captured, or that someone saved on their phone, are not erased.
            </Text>
            {confirmDelete ? (
              <View style={{ gap: 8 }}>
                <Text style={[styles.label, { color: colors.foreground }]}>Delete your details now? This can't be undone.</Text>
                <Pressable
                  onPress={() => void doDelete()}
                  disabled={busy !== null}
                  accessibilityRole="button"
                  style={({ pressed }) => [styles.primaryButton, { backgroundColor: "#dc2626", opacity: pressed || busy !== null ? 0.7 : 1 }]}
                >
                  {busy === "delete" ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryButtonText}>Yes, delete my details</Text>}
                </Pressable>
                <Pressable onPress={() => setConfirmDelete(false)} accessibilityRole="button" style={[styles.secondaryButton, { borderColor: colors.border }]}>
                  <Text style={[styles.secondaryButtonText, { color: colors.foreground }]}>Cancel</Text>
                </Pressable>
              </View>
            ) : (
              <Pressable onPress={() => setConfirmDelete(true)} accessibilityRole="button" style={[styles.secondaryButton, { borderColor: "#dc2626" }]}>
                <Text style={[styles.secondaryButtonText, { color: "#dc2626" }]}>Delete my details</Text>
              </Pressable>
            )}
          </View>
        </>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 14 },
  intro: { fontSize: 15, lineHeight: 22 },
  primaryButton: { borderRadius: 14, paddingVertical: 14, alignItems: "center" },
  primaryButtonText: { color: "#fff", fontSize: 16, fontWeight: "700" },
  secondaryButton: { borderRadius: 12, paddingVertical: 12, alignItems: "center", borderWidth: 1.5 },
  secondaryButtonText: { fontSize: 15, fontWeight: "700" },
  notice: { borderWidth: 1, borderRadius: 12, padding: 12 },
  noticeText: { fontSize: 14, lineHeight: 20 },
  section: { borderWidth: 1, borderRadius: 16, padding: 16, gap: 10 },
  sectionTitle: { fontSize: 16, fontWeight: "700" },
  small: { fontSize: 13, lineHeight: 19 },
  label: { fontSize: 13, fontWeight: "600" },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 15 },
});
