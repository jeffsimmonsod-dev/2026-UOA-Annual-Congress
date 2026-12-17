import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect } from "expo-router";
import React, { useCallback, useState } from "react";
import { FlatList, Linking, Pressable, Share, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useColors } from "@/hooks/useColors";
import { deleteFromMyPeople, loadMyPeople } from "@/services/myPeople";
import { shareText, type SavedPerson } from "@/utils/myPeople";

/**
 * People I've scanned / My People (Release 2 spec 4.4 and 5.5): snapshots
 * saved on this phone only, deletable one by one. Nothing here is sent to
 * the server or added to the phone's contacts.
 */
export default function MyPeopleScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [people, setPeople] = useState<SavedPerson[] | null>(null);
  const [confirmKey, setConfirmKey] = useState<string | null>(null);

  useFocusEffect(
    useCallback(() => {
      void loadMyPeople().then(setPeople);
    }, []),
  );

  return (
    <FlatList
      style={{ backgroundColor: colors.background }}
      data={people ?? []}
      keyExtractor={(p) => p.key}
      contentContainerStyle={{ padding: 16, gap: 10, paddingBottom: insets.bottom + 32 }}
      ListHeaderComponent={
        <Text style={[styles.body, { color: colors.mutedForeground }]}>
          Saved on this phone only. Each card shows what the person shared when you saved it.
        </Text>
      }
      ListEmptyComponent={
        people === null ? null : (
          <Text style={[styles.body, { color: colors.mutedForeground, textAlign: "center", marginTop: 24 }]}>
            Nobody saved yet. Scan someone's badge and tap "Save to My People".
          </Text>
        )
      }
      renderItem={({ item }) => {
        const name = [item.firstName, item.lastName].filter(Boolean).join(" ") + (item.credentials ? `, ${item.credentials}` : "");
        const confirming = confirmKey === item.key;
        return (
          <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <Text style={[styles.name, { color: colors.foreground }]}>{name}</Text>
            {[item.practice, item.city].filter(Boolean).length ? (
              <Text style={[styles.sub, { color: colors.mutedForeground }]}>{[item.practice, item.city].filter(Boolean).join(" · ")}</Text>
            ) : null}
            {item.email ? (
              <Pressable onPress={() => void Linking.openURL(`mailto:${item.email}`)} accessibilityRole="link">
                <Text style={[styles.contact, { color: colors.primary }]}>{item.email}</Text>
              </Pressable>
            ) : null}
            {item.phone ? (
              <Pressable onPress={() => void Linking.openURL(`tel:${item.phone}`)} accessibilityRole="link">
                <Text style={[styles.contact, { color: colors.primary }]}>{item.phone}</Text>
              </Pressable>
            ) : null}
            <View style={styles.actions}>
              <Pressable onPress={() => void Share.share({ message: shareText(item) })} accessibilityRole="button" accessibilityLabel={`Share ${name}`} style={styles.action}>
                <Ionicons name="share-outline" size={16} color={colors.primary} />
                <Text style={[styles.actionText, { color: colors.primary }]}>Share</Text>
              </Pressable>
              {confirming ? (
                <>
                  <Pressable
                    onPress={async () => {
                      setPeople(await deleteFromMyPeople(item.key));
                      setConfirmKey(null);
                    }}
                    accessibilityRole="button"
                    style={styles.action}
                  >
                    <Text style={[styles.actionText, { color: "#dc2626" }]}>Yes, remove</Text>
                  </Pressable>
                  <Pressable onPress={() => setConfirmKey(null)} accessibilityRole="button" style={styles.action}>
                    <Text style={[styles.actionText, { color: colors.mutedForeground }]}>Cancel</Text>
                  </Pressable>
                </>
              ) : (
                <Pressable onPress={() => setConfirmKey(item.key)} accessibilityRole="button" accessibilityLabel={`Remove ${name}`} style={styles.action}>
                  <Ionicons name="trash-outline" size={16} color="#dc2626" />
                  <Text style={[styles.actionText, { color: "#dc2626" }]}>Remove</Text>
                </Pressable>
              )}
            </View>
          </View>
        );
      }}
    />
  );
}

const styles = StyleSheet.create({
  body: { fontSize: 13, lineHeight: 19, marginBottom: 4 },
  card: { borderWidth: 1, borderRadius: 14, padding: 14, gap: 4 },
  name: { fontSize: 16, fontWeight: "700" },
  sub: { fontSize: 13 },
  contact: { fontSize: 14, fontWeight: "600", paddingVertical: 2 },
  actions: { flexDirection: "row", gap: 16, marginTop: 6 },
  action: { flexDirection: "row", alignItems: "center", gap: 5, paddingVertical: 4 },
  actionText: { fontSize: 14, fontWeight: "700" },
});
