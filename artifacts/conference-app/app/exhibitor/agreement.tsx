import { Ionicons } from "@expo/vector-icons";
import { Redirect, router } from "expo-router";
import React, { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useExhibitor } from "@/context/ExhibitorContext";
import { useColors } from "@/hooks/useColors";
import { ExhibitorApiError, fetchAgreement, type LeadAgreement } from "@/services/exhibitor";
import { LEAD_AGREEMENT } from "@/utils/leadAgreement";

/**
 * Exhibitor Lead-Use Agreement (Release 2 spec 6.5), shown in full. Before
 * the first scan or export the exhibitor ticks the box and taps Accept; the
 * server stores the time and version for the company. Afterwards it stays
 * readable from the lead list. The server's copy is used when online (it
 * decides the version); the same text is bundled for reading offline.
 */
export default function AgreementScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { loaded, session, accept } = useExhibitor();
  const [agreement, setAgreement] = useState<LeadAgreement>(LEAD_AGREEMENT);
  const [fromServer, setFromServer] = useState(false);
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void fetchAgreement()
      .then((a) => {
        setAgreement(a);
        setFromServer(true);
      })
      .catch(() => {});
  }, []);

  if (loaded && !session) return <Redirect href="/exhibitor/login" />;
  const mustAccept = !!session && !session.agreementAccepted;

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await accept(agreement.version);
      router.replace("/exhibitor");
    } catch (err) {
      setError(err instanceof ExhibitorApiError ? err.message : "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={[styles.container, { paddingBottom: insets.bottom + 32 }]}>
      <Text style={[styles.title, { color: colors.foreground }]}>{agreement.title}</Text>
      <Text style={[styles.subtitle, { color: colors.mutedForeground }]}>{agreement.subtitle}</Text>
      <Text style={[styles.body, { color: colors.foreground }]}>{agreement.intro}</Text>
      {agreement.items.map((item, i) => (
        <Text key={item.heading} style={[styles.body, { color: colors.foreground }]}>
          {i + 1}. <Text style={{ fontWeight: "700" }}>{item.heading}</Text> {item.text}
        </Text>
      ))}

      {mustAccept ? (
        <View style={{ gap: 12, marginTop: 8 }}>
          <Pressable
            onPress={() => setChecked((c) => !c)}
            accessibilityRole="checkbox"
            accessibilityState={{ checked }}
            style={[styles.check, { borderColor: checked ? colors.primary : colors.border, backgroundColor: colors.card }]}
          >
            <Ionicons name={checked ? "checkbox" : "square-outline"} size={24} color={checked ? colors.primary : colors.mutedForeground} />
            <Text style={[styles.checkText, { color: colors.foreground }]}>{agreement.checkboxLabel}</Text>
          </Pressable>
          {!fromServer ? (
            <Text style={[styles.small, { color: colors.mutedForeground }]}>Connect to the internet to accept.</Text>
          ) : null}
          {error ? <Text style={[styles.small, { color: "#dc2626" }]}>{error}</Text> : null}
          <Pressable
            onPress={() => void submit()}
            disabled={!checked || busy || !fromServer}
            accessibilityRole="button"
            style={({ pressed }) => [
              styles.primaryButton,
              { backgroundColor: colors.primary, opacity: !checked || busy || !fromServer ? 0.5 : pressed ? 0.8 : 1 },
            ]}
          >
            {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryButtonText}>Accept</Text>}
          </Pressable>
        </View>
      ) : session ? (
        <Text style={[styles.small, { color: colors.mutedForeground, marginTop: 8 }]}>
          Accepted for {session.companyName} (version {session.agreementVersion}).
        </Text>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 10 },
  title: { fontSize: 20, fontWeight: "800" },
  subtitle: { fontSize: 14, fontWeight: "600", marginBottom: 4 },
  body: { fontSize: 14, lineHeight: 21 },
  small: { fontSize: 13, lineHeight: 19 },
  check: { flexDirection: "row", alignItems: "center", gap: 12, borderWidth: 1.5, borderRadius: 12, padding: 14 },
  checkText: { flex: 1, fontSize: 14, fontWeight: "600", lineHeight: 20 },
  primaryButton: { borderRadius: 14, paddingVertical: 14, alignItems: "center" },
  primaryButtonText: { color: "#fff", fontSize: 16, fontWeight: "700" },
});
