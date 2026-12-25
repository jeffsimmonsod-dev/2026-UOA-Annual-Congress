import { Ionicons } from "@expo/vector-icons";
import React from "react";
import { Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import ZoomableImage from "@/components/ZoomableImage";
import { communityImageUrl } from "@/services/community";

/** Full-screen photos of one post, with arrows between them. Closed while `index` is null. */
export function PhotoViewer({
  photos, index, name, headers, onIndexChange, onClose,
}: {
  photos: string[];
  index: number | null;
  name: string;
  /** Moderators: the admin PIN header, needed for the photos of a hidden post. */
  headers?: Record<string, string>;
  onIndexChange: (index: number) => void;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const path = index === null ? undefined : photos[index];
  return (
    <Modal visible={!!path} animationType="fade" transparent statusBarTranslucent onRequestClose={onClose}>
      <GestureHandlerRootView style={styles.viewer}>
        {index !== null && path && (
          <>
            <ZoomableImage key={path} uri={communityImageUrl(path)} headers={headers} />
            <View style={styles.viewerInfo} pointerEvents="none">
              <Text style={styles.viewerName}>{name}</Text>
              <Text style={styles.viewerHint}>{photos.length > 1 ? `Photo ${index + 1} of ${photos.length} · ` : ""}Pinch to zoom</Text>
            </View>
            {index > 0 && (
              <Pressable accessibilityRole="button" accessibilityLabel="Previous photo" style={[styles.viewerArrow, { left: 12 }]} onPress={() => onIndexChange(index - 1)}>
                <Ionicons name="chevron-back" size={26} color="#fff" />
              </Pressable>
            )}
            {index < photos.length - 1 && (
              <Pressable accessibilityRole="button" accessibilityLabel="Next photo" style={[styles.viewerArrow, { right: 12 }]} onPress={() => onIndexChange(index + 1)}>
                <Ionicons name="chevron-forward" size={26} color="#fff" />
              </Pressable>
            )}
            <Pressable accessibilityRole="button" accessibilityLabel="Close photo" style={[styles.viewerClose, { top: Math.max(insets.top, 20) + 6 }]} onPress={onClose}>
              <Ionicons name="close-circle" size={36} color="rgba(255,255,255,0.85)" />
            </Pressable>
          </>
        )}
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  viewer: { flex: 1, backgroundColor: "#000", alignItems: "center", justifyContent: "center" },
  viewerInfo: { position: "absolute", bottom: 50, left: 24, right: 24, alignItems: "center", gap: 4 },
  viewerName: { color: "#fff", fontSize: 16, fontWeight: "700" },
  viewerHint: { color: "rgba(255,255,255,0.7)", fontSize: 13 },
  viewerArrow: { position: "absolute", top: "50%", marginTop: -23, width: 46, height: 46, borderRadius: 23, backgroundColor: "rgba(0,0,0,0.5)", alignItems: "center", justifyContent: "center" },
  viewerClose: { position: "absolute", right: 16 },
});
