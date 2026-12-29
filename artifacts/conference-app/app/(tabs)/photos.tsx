import React, { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { CommunityLeaderboard } from "@/components/CommunityFeatures";
import { CommunityFeed } from "@/components/CommunityFeed";
import { useProfile } from "@/context/ProfileContext";
import { useColors } from "@/hooks/useColors";
import { getOrCreatePhotoSessionToken, onPhotoSessionTokenChange } from "@/services/community";

const SECTIONS = [
  { key: "feed", label: "Feed" },
  { key: "leaderboard", label: "Leaderboard" },
] as const;

/** Community tab (the file keeps its old name so /photos links still work). */
export default function CommunityScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { profile } = useProfile();
  const name = profile?.name?.trim() ?? "";
  const [section, setSection] = useState<(typeof SECTIONS)[number]["key"]>("feed");
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [sessionError, setSessionError] = useState("");

  const startSession = async () => {
    try {
      setSessionToken(await getOrCreatePhotoSessionToken());
      setSessionError("");
    } catch (error) {
      setSessionError(error instanceof Error ? error.message : "Could not start your community session.");
    }
  };
  useEffect(() => { void startSession(); }, []);

  // When any request finds the stored token was rejected and replaces it,
  // pick up the new token here too.
  useEffect(() => onPhotoSessionTokenChange((token) => {
    setSessionToken(token);
    setSessionError("");
  }), []);

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <View style={[styles.communityHeader, { paddingTop: insets.top + 8, backgroundColor: colors.background }]}>
        <Text style={[styles.communityTitle, { color: colors.primary }]}>Community</Text>
        <Text numberOfLines={1} style={[styles.communityProfileName, { color: colors.mutedForeground }]}>
          {name ? `Community name · ${name}` : "Complete your attendee profile to participate"}
        </Text>
        <View accessibilityRole="tablist" style={[styles.sectionSwitch, { backgroundColor: colors.muted }]}>
          {SECTIONS.map(({ key, label }) => {
            const selected = section === key;
            return (
              <Pressable key={key} accessibilityRole="tab" accessibilityState={{ selected }} onPress={() => setSection(key)} style={[styles.sectionTab, selected && { backgroundColor: colors.card, shadowColor: "#000", shadowOpacity: 0.08, shadowRadius: 4, elevation: 1 }]}>
                <Text style={[styles.sectionTabText, { color: selected ? colors.foreground : colors.mutedForeground }]}>{label}</Text>
              </Pressable>
            );
          })}
        </View>
        {!!sessionError && <View style={styles.sessionErrorRow}><Text style={[styles.sessionError, { color: colors.destructive }]}>{sessionError}</Text><Pressable onPress={startSession}><Text style={[styles.retrySessionText, { color: colors.primary }]}>Retry</Text></Pressable></View>}
      </View>
      {/* The feed stays mounted so its scroll position and a draft post survive a look at the leaderboard. */}
      <View style={[{ flex: 1 }, section !== "feed" && { display: "none" }]}>
        <CommunityFeed sessionToken={sessionToken} name={name} />
      </View>
      {section === "leaderboard" && <CommunityLeaderboard sessionToken={sessionToken} name={name} />}
    </View>
  );
}

const styles = StyleSheet.create({
  communityHeader: {
    paddingHorizontal: 16,
    paddingBottom: 10,
    zIndex: 1,
  },
  communityTitle: {
    fontSize: 26,
    fontWeight: "800",
    letterSpacing: -0.5,
    marginBottom: 12,
  },
  communityProfileName: {
    fontSize: 12,
    fontWeight: "600",
    marginTop: -7,
    marginBottom: 12,
  },
  sectionSwitch: {
    flexDirection: "row",
    borderRadius: 13,
    padding: 4,
    gap: 2,
  },
  sectionTab: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 10,
    paddingHorizontal: 4,
    borderRadius: 10,
  },
  sectionTabText: {
    fontSize: 12,
    fontWeight: "700",
  },
  sessionError: {
    marginTop: 8,
    fontSize: 12,
  },
  sessionErrorRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  retrySessionText: {
    fontSize: 12,
    fontWeight: "700",
    paddingVertical: 6,
    paddingHorizontal: 8,
  },
});
