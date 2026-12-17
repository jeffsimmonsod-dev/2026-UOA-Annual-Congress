import { Ionicons } from "@expo/vector-icons";
import { Redirect, router, useFocusEffect } from "expo-router";
import * as FileSystem from "expo-file-system/legacy";
import * as Sharing from "expo-sharing";
import React, { useCallback, useMemo, useState } from "react";
import { ActivityIndicator, FlatList, Modal, Platform, Pressable, RefreshControl, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import LeadEditor from "@/components/LeadEditor";
import { useExhibitor } from "@/context/ExhibitorContext";
import { useColors } from "@/hooks/useColors";
import { ExhibitorApiError, fetchLeads, fetchLeadsCsv, updateLead, type Lead } from "@/services/exhibitor";
import { leadMatches } from "@/utils/leadQueue";

const RATING_LABEL: Record<string, { label: string; color: string }> = {
  hot: { label: "Hot", color: "#dc2626" },
  warm: { label: "Warm", color: "#f59e0b" },
  cold: { label: "Cold", color: "#0ea5e9" },
};

/**
 * Exhibitor leads (Release 2 spec 6.4): search, note, rating, time; scans
 * waiting to be sent; Export CSV (the server's spreadsheet-safe file, opened
 * in the share sheet); the lead-use agreement; Log out. Every device signed
 * in with the company's code sees the same list.
 */
export default function ExhibitorLeadsScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { loaded, session, withToken, logout, pendingCount, sending, flush } = useExhibitor();
  const [leads, setLeads] = useState<Lead[] | null>(null);
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [editing, setEditing] = useState<Lead | null>(null);
  const [confirmLogout, setConfirmLogout] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      await flush();
      const res = await withToken(fetchLeads);
      setLeads(res.leads);
    } catch (err) {
      setError(err instanceof ExhibitorApiError ? err.message : "Something went wrong. Please try again.");
    }
  }, [flush, withToken]);

  useFocusEffect(
    useCallback(() => {
      if (session?.agreementAccepted) void load();
    }, [session?.agreementAccepted, load]),
  );

  const shown = useMemo(() => (leads ?? []).filter((l) => leadMatches(l, query)), [leads, query]);

  if (loaded && !session) return <Redirect href="/exhibitor/login" />;
  if (session && !session.agreementAccepted) return <Redirect href="/exhibitor/agreement" />;
  if (!session) return null;

  const exportCsv = async () => {
    setExporting(true);
    setError(null);
    try {
      const csv = await withToken(fetchLeadsCsv);
      const name = `${session.companyName.replace(/[^A-Za-z0-9 _-]/g, "").trim().replace(/\s+/g, "-") || "leads"}-leads.csv`;
      if (Platform.OS === "web") {
        const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
        const a = document.createElement("a");
        a.href = url;
        a.download = name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
        return;
      }
      const uri = `${FileSystem.cacheDirectory}${name}`;
      await FileSystem.writeAsStringAsync(uri, csv, { encoding: FileSystem.EncodingType.UTF8 });
      if (!(await Sharing.isAvailableAsync())) {
        setError("Sharing isn't available on this device.");
        return;
      }
      await Sharing.shareAsync(uri, { mimeType: "text/csv", UTI: "public.comma-separated-values-text", dialogTitle: "Export leads" });
    } catch (err) {
      setError(err instanceof ExhibitorApiError ? err.message : "The export didn't work. Please try again.");
    } finally {
      setExporting(false);
    }
  };

  const header = (
    <View style={{ gap: 12, paddingBottom: 8 }}>
      <Text style={[styles.company, { color: colors.foreground }]}>{session.companyName}</Text>
      <View style={styles.buttons}>
        <Pressable onPress={() => router.push("/exhibitor/scan")} accessibilityRole="button" style={({ pressed }) => [styles.bigButton, { backgroundColor: colors.primary, opacity: pressed ? 0.85 : 1 }]}>
          <Ionicons name="scan-outline" size={20} color="#fff" />
          <Text style={styles.bigButtonText}>Scan a lead</Text>
        </Pressable>
        <Pressable
          onPress={() => void exportCsv()}
          disabled={exporting}
          accessibilityRole="button"
          style={({ pressed }) => [styles.bigButton, { backgroundColor: colors.card, borderColor: colors.border, borderWidth: 1, opacity: pressed || exporting ? 0.7 : 1 }]}
        >
          {exporting ? <ActivityIndicator color={colors.primary} /> : <Ionicons name="download-outline" size={20} color={colors.primary} />}
          <Text style={[styles.bigButtonText, { color: colors.primary }]}>Export CSV</Text>
        </Pressable>
      </View>
      {session.exportDeadline ? (
        <Text style={[styles.small, { color: colors.mutedForeground }]}>You can export leads until {session.exportDeadline}.</Text>
      ) : null}
      {pendingCount > 0 ? (
        <Pressable onPress={() => void flush()} accessibilityRole="button" style={[styles.pending, { backgroundColor: "#f59e0b15", borderColor: "#f59e0b40" }]}>
          <Ionicons name="cloud-upload-outline" size={18} color="#b45309" />
          <Text style={[styles.small, { color: colors.foreground, flex: 1 }]}>
            {pendingCount} scan{pendingCount === 1 ? "" : "s"} waiting to be sent{sending ? " (sending…)" : ". Tap to send now."}
          </Text>
        </Pressable>
      ) : null}
      {error ? <Text style={[styles.small, { color: "#dc2626" }]}>{error}</Text> : null}
      <TextInput
        value={query}
        onChangeText={setQuery}
        placeholder="Search leads"
        placeholderTextColor={colors.mutedForeground}
        autoCorrect={false}
        accessibilityLabel="Search leads"
        style={[styles.search, { color: colors.foreground, borderColor: colors.border, backgroundColor: colors.card }]}
      />
      <Text style={[styles.small, { color: colors.mutedForeground }]}>
        {leads === null ? "Loading…" : `${leads.length} lead${leads.length === 1 ? "" : "s"}`}
      </Text>
    </View>
  );

  const footer = (
    <View style={{ gap: 8, marginTop: 16 }}>
      <Pressable onPress={() => router.push("/exhibitor/agreement")} accessibilityRole="button" style={styles.linkRow}>
        <Ionicons name="document-text-outline" size={18} color={colors.primary} />
        <Text style={[styles.link, { color: colors.primary }]}>Exhibitor Lead-Use Agreement</Text>
      </Pressable>
      {confirmLogout && pendingCount > 0 ? (
        <Text style={[styles.small, { color: "#b45309" }]}>
          {pendingCount} scan{pendingCount === 1 ? " hasn't" : "s haven't"} been sent yet. Logging out deletes{" "}
          {pendingCount === 1 ? "it" : "them"} from this phone. If you're online, tap the waiting line above to send first.
        </Text>
      ) : null}
      {confirmLogout ? (
        <View style={styles.buttons}>
          <Pressable
            onPress={async () => {
              await logout();
              router.replace("/exhibitor/login");
            }}
            accessibilityRole="button"
            style={[styles.bigButton, { backgroundColor: "#dc2626" }]}
          >
            <Text style={styles.bigButtonText}>{pendingCount ? "Log out and delete" : "Log out"}</Text>
          </Pressable>
          <Pressable onPress={() => setConfirmLogout(false)} accessibilityRole="button" style={[styles.bigButton, { borderColor: colors.border, borderWidth: 1 }]}>
            <Text style={[styles.bigButtonText, { color: colors.foreground }]}>Cancel</Text>
          </Pressable>
        </View>
      ) : (
        <Pressable onPress={() => setConfirmLogout(true)} accessibilityRole="button" style={styles.linkRow}>
          <Ionicons name="log-out-outline" size={18} color="#dc2626" />
          <Text style={[styles.link, { color: "#dc2626" }]}>Log out of exhibitor mode</Text>
        </Pressable>
      )}
    </View>
  );

  return (
    <>
      <FlatList
        style={{ backgroundColor: colors.background }}
        data={shown}
        keyExtractor={(l) => String(l.id)}
        contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 32 }}
        ListHeaderComponent={header}
        ListFooterComponent={footer}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={async () => {
              setRefreshing(true);
              await load();
              setRefreshing(false);
            }}
          />
        }
        renderItem={({ item }) => {
          const r = item.rating ? RATING_LABEL[item.rating] : null;
          return (
            <Pressable onPress={() => setEditing(item)} accessibilityRole="button" style={({ pressed }) => [styles.row, { borderBottomColor: colors.border }, pressed && { backgroundColor: colors.muted }]}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={[styles.name, { color: colors.foreground }]}>
                  {`${item.firstName} ${item.lastName}`.trim()}
                  {item.credentials ? `, ${item.credentials}` : ""}
                </Text>
                {[item.practice, item.city].filter(Boolean).length ? (
                  <Text style={[styles.small, { color: colors.mutedForeground }]}>{[item.practice, item.city].filter(Boolean).join(" · ")}</Text>
                ) : null}
                {item.email || item.phone ? (
                  <Text style={[styles.small, { color: colors.foreground }]}>{[item.email, item.phone].filter(Boolean).join(" · ")}</Text>
                ) : null}
                {item.note ? <Text style={[styles.small, { color: colors.foreground, fontStyle: "italic" }]}>{item.note}</Text> : null}
                <Text style={[styles.time, { color: colors.mutedForeground }]}>{new Date(item.scannedAt).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" })}</Text>
              </View>
              {r ? (
                <View style={[styles.ratingPill, { backgroundColor: r.color + "18", borderColor: r.color }]}>
                  <Text style={[styles.ratingText, { color: r.color }]}>{r.label}</Text>
                </View>
              ) : null}
            </Pressable>
          );
        }}
      />
      <Modal visible={editing !== null} transparent animationType="slide" onRequestClose={() => setEditing(null)}>
        <Pressable style={styles.backdrop} onPress={() => setEditing(null)} accessibilityLabel="Close" />
        <View style={[styles.sheet, { backgroundColor: colors.background, paddingBottom: insets.bottom + 16 }]}>
          {editing ? (
            <>
              <Text style={[styles.name, { color: colors.foreground }]}>{`${editing.firstName} ${editing.lastName}`.trim()}</Text>
              <LeadEditor
                key={editing.id}
                initialNote={editing.note}
                initialRating={editing.rating}
                saveLabel="Save"
                onSave={async (note, rating) => {
                  const updated = await withToken((t) => updateLead(t, editing.id, { note, rating }));
                  setLeads((prev) => (prev ?? []).map((l) => (l.id === updated.id ? updated : l)));
                  setEditing(null);
                }}
              />
            </>
          ) : null}
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  company: { fontSize: 20, fontWeight: "800" },
  buttons: { flexDirection: "row", gap: 10 },
  bigButton: { flex: 1, flexDirection: "row", gap: 8, alignItems: "center", justifyContent: "center", paddingVertical: 13, borderRadius: 14 },
  bigButtonText: { color: "#fff", fontSize: 15, fontWeight: "700" },
  small: { fontSize: 13, lineHeight: 19 },
  pending: { flexDirection: "row", alignItems: "center", gap: 8, borderWidth: 1, borderRadius: 12, padding: 12 },
  search: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, fontSize: 15 },
  row: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth },
  name: { fontSize: 15, fontWeight: "700" },
  time: { fontSize: 12, marginTop: 2 },
  ratingPill: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  ratingText: { fontSize: 12, fontWeight: "800" },
  linkRow: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 8 },
  link: { fontSize: 15, fontWeight: "600" },
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.35)" },
  sheet: { padding: 16, gap: 12, borderTopLeftRadius: 20, borderTopRightRadius: 20 },
});
