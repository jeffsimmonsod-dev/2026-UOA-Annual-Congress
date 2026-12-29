import React from "react";
import { Image, StyleSheet } from "react-native";

export default function ZoomableImage({ uri, headers }: { uri: string; headers?: Record<string, string> }) {
  return (
    <Image
      source={{ uri, headers }}
      style={styles.fsImage}
      resizeMode="contain"
    />
  );
}

const styles = StyleSheet.create({
  fsImage: {
    width: "100%",
    height: "100%",
  },
});
