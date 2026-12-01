import { Ionicons } from "@expo/vector-icons";
import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import conferenceConfig from "@/conference.config";
import { useColors } from "@/hooks/useColors";
import { apiFetch } from "@/services/apiFetch";
import { getDeviceId } from "@/services/deviceId";

const API_BASE = conferenceConfig.apiBaseUrl || `https://${process.env.EXPO_PUBLIC_DOMAIN}`;
const COMMENT_MAX = 1000;

export default function CourseFeedback({ sessionId }: { sessionId: string }) {
  const colors = useColors();
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const deviceToken = await getDeviceId();
      const res = await apiFetch(`${API_BASE}/api/session-ratings/${encodeURIComponent(sessionId)}`, {
        headers: { "X-Device-Token": deviceToken },
      });
      if (!res.ok) throw new Error("load failed");
      const data = (await res.json()) as { rating?: number | null; comment?: string | null };
      setRating(typeof data.rating === "number" ? data.rating : 0);
      setComment(data.comment ?? "");
    } catch {
      setError("Couldn't load your rating.");
    }
    setLoading(false);
  }, [sessionId]);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async () => {
    if (rating < 1) {
      setError("Please choose a star rating.");
      return;
    }
    setSaving(true);
    setError("");
    setSaved(false);
    try {
      const deviceToken = await getDeviceId();
      const res = await apiFetch(`${API_BASE}/api/session-ratings/${encodeURIComponent(sessionId)}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Device-Token": deviceToken,
        },
        body: JSON.stringify({ rating, comment: comment.trim() || null }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(data.error || "Couldn't save your rating. Please try again.");
        setSaving(false);
        return;
      }
      setSaved(true);
    } catch {
      setError("Couldn't reach the server. Check your connection.");
    }
    setSaving(false);
  };

  return (
    <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
      <Text style={[styles.title, { color: colors.foreground }]}>Rate this course</Text>
      {loading ? (
        <ActivityIndicator color={colors.primary} style={{ marginVertical: 8 }} />
      ) : (
        <>
          <View style={styles.stars}>
            {[1, 2, 3, 4, 5].map((value) => (
              <Pressable
                key={value}
                onPress={() => {
                  setRating(value);
                  setSaved(false);
                  setError("");
                }}
                accessibilityRole="button"
                accessibilityLabel={`${value} star${value === 1 ? "" : "s"}`}
                hitSlop={6}
              >
                <Ionicons
                  name={value <= rating ? "star" : "star-outline"}
                  size={32}
                  color={value <= rating ? "#f5b301" : colors.mutedForeground}
                />
              </Pressable>
            ))}
          </View>
          <TextInput
            value={comment}
            onChangeText={(text) => {
              setComment(text.slice(0, COMMENT_MAX));
              setSaved(false);
            }}
            placeholder="Optional comments"
            placeholderTextColor={colors.mutedForeground}
            multiline
            textAlignVertical="top"
            maxLength={COMMENT_MAX}
            style={[
              styles.comment,
              {
                color: colors.foreground,
                backgroundColor: colors.background,
                borderColor: colors.border,
              },
            ]}
          />
          <Pressable
            onPress={() => void save()}
            disabled={saving}
            style={({ pressed }) => [
              styles.submit,
              { backgroundColor: colors.primary, opacity: pressed || saving ? 0.8 : 1 },
            ]}
          >
            {saving ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <Text style={styles.submitText}>Submit rating</Text>
            )}
          </Pressable>
          {saved && (
            <Text style={[styles.status, { color: colors.primary }]}>✓ Rating saved</Text>
          )}
          {!!error && <Text style={[styles.status, { color: "#dc2626" }]}>{error}</Text>}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 14, borderWidth: 1, padding: 14, gap: 12 },
  title: { fontSize: 16, fontWeight: "700" },
  stars: { flexDirection: "row", gap: 8 },
  comment: {
    minHeight: 90,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    lineHeight: 22,
  },
  submit: {
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 12,
    paddingVertical: 12,
  },
  submitText: { color: "#fff", fontSize: 15, fontWeight: "700" },
  status: { fontSize: 13, fontWeight: "600" },
});
