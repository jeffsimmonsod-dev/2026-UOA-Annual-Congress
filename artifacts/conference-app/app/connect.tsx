import { router } from "expo-router";
import React from "react";
import { ScrollView, StyleSheet } from "react-native";
import ActionRow from "@/components/ActionRow";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useColors } from "@/hooks/useColors";
import event from "@event";

/**
 * Opened by the round center button in the bottom bar (Release 2 spec 4.1 and
 * 4.3). Shown as a sheet on top of the tabs; it is not a swipe page.
 * Badge, QR, scanning and privacy actions are added on top of this screen.
 */
export default function ConnectScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();

  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={[styles.container, { paddingBottom: insets.bottom + 24 }]}
    >
      {event.content.exhibitHall ? (
        <ActionRow
          icon="storefront-outline"
          title="Scan a booth code"
          subtitle="Exhibit hall passport and raffle"
          onPress={() => {
            router.back();
            router.push({ pathname: "/exhibit-hall", params: { scan: "true" } });
          }}
        />
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 12 },
});
