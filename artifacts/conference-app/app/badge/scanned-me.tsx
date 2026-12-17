import { Ionicons } from "@expo/vector-icons";
import { Redirect } from "expo-router";
import React, { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, FlatList, RefreshControl, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useBadge } from "@/context/BadgeContext";
import { useColors } from "@/hooks/useColors";
import { BadgeApiError, fetchScannedMe, type ScannedMeEntry } from "@/services/badge";

/**
 * People who scanned me (Release 2 spec 5.5): exhibitors by company name,
 * attendees by name (or "An attendee" when that person is Hidden), and when.
 */
export default function ScannedMeScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { loaded, badge, withToken } = useBadge();
  const [scans, setScans] = useState<ScannedMeEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      setScans(await withToken(fetchScannedMe));
    } catch (err) {
      setError(err instanceof BadgeApiError ? err.message : "Something went wrong. Please try again.");
    }
  }, [withToken]);

  useEffect(() => {
    if (badge) void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [!!badge, load]);

  if (loaded && !badge) return <Redirect href="/badge/claim" />;

  return (
    <FlatList
      style={{ backgroundColor: colors.background }}
      data={scans ?? []}
      keyExtractor={(s, i) => `${s.kind}-${s.name}-${s.scannedAt}-${i}`}
      contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 32 }}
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
      ListHeaderComponent={
        error ? <Text style={[styles.body, { color: "#dc2626", marginBottom: 12 }]}>{error}</Text> : null
      }
      ListEmptyComponent={
        scans === null ? (
          error ? null : <ActivityIndicator color={colors.primary} style={{ marginTop: 32 }} />
        ) : (
          <Text style={[styles.body, { color: colors.mutedForeground, textAlign: "center", marginTop: 32 }]}>
            Nobody has scanned your badge yet.
          </Text>
        )
      }
      renderItem={({ item }) => (
        <View style={[styles.row, { borderBottomColor: colors.border }]}>
          <View style={[styles.icon, { backgroundColor: colors.primary + "15" }]}>
            <Ionicons name={item.kind === "exhibitor" ? "storefront-outline" : "person-outline"} size={18} color={colors.primary} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[styles.name, { color: colors.foreground }]}>{item.name}</Text>
            <Text style={[styles.sub, { color: colors.mutedForeground }]}>
              {item.kind === "exhibitor" ? "Exhibitor" : "Attendee"} · {formatWhen(item.scannedAt)}
            </Text>
          </View>
        </View>
      )}
    />
  );
}

function formatWhen(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" });
}

const styles = StyleSheet.create({
  body: { fontSize: 14, lineHeight: 21 },
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth },
  icon: { width: 36, height: 36, borderRadius: 10, alignItems: "center", justifyContent: "center" },
  name: { fontSize: 15, fontWeight: "600" },
  sub: { fontSize: 13, marginTop: 2 },
});
