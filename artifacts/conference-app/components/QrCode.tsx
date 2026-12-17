import React, { useMemo } from "react";
import { View } from "react-native";
import Svg, { Path, Rect } from "react-native-svg";
import { qrMatrix, qrPath } from "@/utils/qr";

/**
 * A QR code drawn with react-native-svg (already installed; no native code
 * added). Always black on white with a 4-module quiet zone, whatever the
 * app's theme, so any scanner can read it.
 */
export default function QrCode({ value, size, accessibilityLabel }: { value: string; size: number; accessibilityLabel?: string }) {
  const { path, modules } = useMemo(() => {
    const m = qrMatrix(value);
    return { path: qrPath(m, 4), modules: m.size + 8 };
  }, [value]);
  return (
    <View accessible accessibilityRole="image" accessibilityLabel={accessibilityLabel ?? "QR code"} style={{ width: size, height: size }}>
      <Svg width={size} height={size} viewBox={`0 0 ${modules} ${modules}`}>
        <Rect x={0} y={0} width={modules} height={modules} fill="#ffffff" />
        <Path d={path} fill="#000000" />
      </Svg>
    </View>
  );
}
