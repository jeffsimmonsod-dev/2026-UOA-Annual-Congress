import { Ionicons } from "@expo/vector-icons";
import { CameraView, useCameraPermissions } from "expo-camera";
import React, { useCallback, useRef } from "react";
import { Linking, Pressable, StyleSheet, Text, View } from "react-native";
import { useColors } from "@/hooks/useColors";

/**
 * Camera that reads QR codes only (expo-camera, already in the app).
 * Frames are never stored: the camera only reports the text in a QR code
 * (Release 2 spec 7). Used by Claim your badge, Scan someone and Scan a lead.
 *
 * `paused` stops reporting while the parent shows a result; the same code is
 * also ignored for 2 seconds so one QR isn't read twice.
 */
export default function QrScanner({
  onScan,
  paused,
  hint,
  children,
}: {
  onScan: (data: string) => void;
  paused?: boolean;
  hint: string;
  /** Shown under the camera (for example "Can't scan? Type your code"). */
  children?: React.ReactNode;
}) {
  const colors = useColors();
  const [permission, requestPermission] = useCameraPermissions();
  const last = useRef<{ data: string; at: number } | null>(null);

  const handle = useCallback(
    ({ data }: { data: string }) => {
      if (paused) return;
      const now = Date.now();
      if (last.current && last.current.data === data && now - last.current.at < 2000) return;
      last.current = { data, at: now };
      onScan(data);
    },
    [onScan, paused],
  );

  let camera: React.ReactNode;
  if (!permission) {
    camera = <View style={[styles.camera, styles.center]} />;
  } else if (!permission.granted) {
    camera = (
      <View style={[styles.camera, styles.center, { padding: 24, gap: 12 }]}>
        <Ionicons name="camera-outline" size={40} color="#fff" />
        <Text style={styles.permissionText}>
          The camera is used only to read QR codes. It does not take or save photos.
        </Text>
        {permission.canAskAgain ? (
          <Pressable
            onPress={() => void requestPermission()}
            accessibilityRole="button"
            style={[styles.permissionButton, { backgroundColor: colors.primary }]}
          >
            <Text style={styles.permissionButtonText}>Allow camera</Text>
          </Pressable>
        ) : (
          <Pressable
            onPress={() => void Linking.openSettings()}
            accessibilityRole="button"
            style={[styles.permissionButton, { backgroundColor: colors.primary }]}
          >
            <Text style={styles.permissionButtonText}>Open Settings to allow the camera</Text>
          </Pressable>
        )}
      </View>
    );
  } else {
    camera = (
      <View style={styles.camera}>
        <CameraView
          style={StyleSheet.absoluteFill}
          facing="back"
          barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
          onBarcodeScanned={paused ? undefined : handle}
        />
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.center]}>
          <View style={styles.frame} />
        </View>
      </View>
    );
  }

  return (
    <View style={{ gap: 12 }}>
      {camera}
      <Text style={[styles.hint, { color: colors.mutedForeground }]}>{hint}</Text>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  camera: { width: "100%", aspectRatio: 1, borderRadius: 16, overflow: "hidden", backgroundColor: "#000" },
  center: { alignItems: "center", justifyContent: "center" },
  frame: { width: "62%", aspectRatio: 1, borderWidth: 3, borderColor: "rgba(255,255,255,0.85)", borderRadius: 18 },
  hint: { fontSize: 13, textAlign: "center" },
  permissionText: { color: "#fff", fontSize: 14, textAlign: "center", lineHeight: 20 },
  permissionButton: { paddingHorizontal: 18, paddingVertical: 10, borderRadius: 12 },
  permissionButtonText: { color: "#fff", fontWeight: "700", fontSize: 15 },
});
