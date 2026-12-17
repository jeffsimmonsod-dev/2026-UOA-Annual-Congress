import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, FlatList, Modal, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import ActionRow from "@/components/ActionRow";
import PersonCard from "@/components/PersonCard";
import { useBadge } from "@/context/BadgeContext";
import { useColors } from "@/hooks/useColors";
import { BadgeApiError, fetchDirectory, type DirectoryPerson } from "@/services/badge";
import { cardLines } from "@/utils/privacy";

/**
 * Attendee directory (Release 2 spec 5.3). Only claimed attendees can open
 * it, and only claimed attendees at Name only or Full appear. Search by name,
 * practice or city; alphabetical; 50 per page, more on scroll. No "download
 * all". Tapping a person shows the card their level allows.
 */
export default function DirectoryScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { loaded, badge, withToken } = useBadge();
  const [query, setQuery] = useState("");
  const [people, setPeople] = useState<DirectoryPerson[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<DirectoryPerson | null>(null);
  const requestId = useRef(0);

  const load = useCallback(
    async (q: string, nextPage: number) => {
      const id = ++requestId.current;
      setLoading(true);
      setError(null);
      try {
        const res = await withToken((t) => fetchDirectory(t, q, nextPage));
        if (id !== requestId.current) return;
        setPeople((prev) => (nextPage === 1 ? res.people : [...prev, ...res.people]));
        setPage(nextPage);
        setHasMore(res.hasMore);
      } catch (err) {
        if (id === requestId.current) setError(err instanceof BadgeApiError ? err.message : "Something went wrong. Please try again.");
      } finally {
        if (id === requestId.current) setLoading(false);
      }
    },
    [withToken],
  );

  // Search as you type, with a short pause so every key press isn't a request.
  useEffect(() => {
    if (!badge) return;
    const t = setTimeout(() => void load(query, 1), query ? 350 : 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, !!badge, load]);

  if (loaded && !badge) {
    return (
      <View style={[styles.container, { backgroundColor: colors.background }]}>
        <Text style={[styles.body, { color: colors.mutedForeground }]}>
          The attendee directory is for attendees who have claimed their badge.
        </Text>
        <ActionRow icon="qr-code-outline" title="Claim your badge" subtitle="Scan the QR on your badge, or type its code" onPress={() => router.replace("/badge/claim")} primary />
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <View style={styles.searchWrap}>
        <Ionicons name="search" size={18} color={colors.mutedForeground} style={styles.searchIcon} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Search name, practice or city"
          placeholderTextColor={colors.mutedForeground}
          autoCorrect={false}
          returnKeyType="search"
          accessibilityLabel="Search the attendee directory"
          style={[styles.search, { color: colors.foreground, borderColor: colors.border, backgroundColor: colors.card }]}
        />
      </View>
      {error ? <Text style={[styles.error, { color: "#dc2626" }]}>{error}</Text> : null}
      <FlatList
        data={people}
        keyExtractor={(p) => String(p.id)}
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: insets.bottom + 32 }}
        onEndReachedThreshold={0.4}
        onEndReached={() => {
          if (hasMore && !loading) void load(query, page + 1);
        }}
        ListEmptyComponent={
          loading ? null : (
            <Text style={[styles.body, { color: colors.mutedForeground, textAlign: "center", marginTop: 32 }]}>
              {query ? "Nobody matches that search." : "Nobody is listed yet. As people claim their badges, they appear here."}
            </Text>
          )
        }
        ListFooterComponent={loading ? <ActivityIndicator style={{ marginVertical: 16 }} color={colors.primary} /> : null}
        renderItem={({ item }) => {
          const view = cardLines(item.card);
          return (
            <Pressable
              onPress={() => setOpen(item)}
              accessibilityRole="button"
              style={({ pressed }) => [styles.row, { borderBottomColor: colors.border }, pressed && { backgroundColor: colors.muted }]}
            >
              <View style={{ flex: 1 }}>
                <Text style={[styles.rowName, { color: colors.foreground }]}>{view.title}</Text>
                {view.lines.length ? <Text style={[styles.rowSub, { color: colors.mutedForeground }]}>{view.lines.join(" · ")}</Text> : null}
              </View>
              <Ionicons name="chevron-forward" size={16} color={colors.mutedForeground} />
            </Pressable>
          );
        }}
      />
      <Modal visible={open !== null} animationType="slide" transparent onRequestClose={() => setOpen(null)}>
        <Pressable style={styles.backdrop} onPress={() => setOpen(null)} accessibilityLabel="Close" />
        <View style={[styles.sheet, { backgroundColor: colors.background, paddingBottom: insets.bottom + 16 }]}>
          {open ? <PersonCard card={open.card} /> : null}
          <Pressable onPress={() => setOpen(null)} accessibilityRole="button" style={[styles.close, { borderColor: colors.border }]}>
            <Text style={[styles.closeText, { color: colors.foreground }]}>Close</Text>
          </Pressable>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 16, gap: 14 },
  body: { fontSize: 14, lineHeight: 21 },
  searchWrap: { padding: 16, paddingBottom: 8, justifyContent: "center" },
  searchIcon: { position: "absolute", left: 30, zIndex: 1 },
  search: { borderWidth: 1, borderRadius: 12, paddingLeft: 40, paddingRight: 12, paddingVertical: 11, fontSize: 15 },
  error: { paddingHorizontal: 16, fontSize: 14 },
  row: { flexDirection: "row", alignItems: "center", paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, gap: 8 },
  rowName: { fontSize: 15, fontWeight: "600" },
  rowSub: { fontSize: 13, marginTop: 2 },
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.35)" },
  sheet: { padding: 16, gap: 12, borderTopLeftRadius: 20, borderTopRightRadius: 20 },
  close: { borderWidth: 1, borderRadius: 12, paddingVertical: 12, alignItems: "center" },
  closeText: { fontSize: 15, fontWeight: "600" },
});
