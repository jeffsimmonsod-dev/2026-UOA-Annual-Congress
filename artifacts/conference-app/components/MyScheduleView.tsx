import { Ionicons } from "@expo/vector-icons";
import React from "react";
import { Pressable, ScrollView, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import MissingSessionCard from "@/components/MissingSessionCard";
import SessionCard from "@/components/SessionCard";
import { useConferenceData } from "@/context/ConferenceDataContext";
import { useSchedule } from "@/context/ScheduleContext";
import { useColors } from "@/hooks/useColors";
import { openOeTracker } from "@/services/oeTracker";
import { formatCeHours, totalCopeCeHours } from "@/utils/ceHours";
import { groupSavedByDay, missingSavedIds } from "@/utils/scheduleView";

/**
 * "My Schedule": bookmarked sessions by day, the COPE hours total, and the
 * OE Tracker "Scan for CE" launch button. Shown under Schedule's
 * "My Schedule" toggle (Release 2 spec 4.2).
 *
 * Bookmarks still come from ScheduleContext (AsyncStorage), unchanged, so
 * everything people saved before 2.1.0 is still here. The app never records
 * attendance or CE credit: "Scan for CE" only opens OE Tracker.
 */
export default function MyScheduleView({ contentContainerStyle }: { contentContainerStyle?: StyleProp<ViewStyle> }) {
  const colors = useColors();
  const { savedIds } = useSchedule();
  const { docSessions, paraSessions, isLoaded } = useConferenceData();

  const allSessions = [...docSessions, ...paraSessions];
  const byDay = groupSavedByDay(allSessions, savedIds);
  const savedSessions = byDay.flatMap((g) => g.sessions);
  const missingIds = missingSavedIds(savedIds, new Set(allSessions.map((s) => s.id)), isLoaded);
  const ceTotal = totalCopeCeHours(savedSessions);

  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={[styles.container, contentContainerStyle]}
      showsVerticalScrollIndicator={false}
    >
      {savedIds.size === 0 ? (
        <View style={styles.emptyState}>
          <Ionicons name="bookmark-outline" size={56} color={colors.mutedForeground} />
          <Text style={[styles.emptyTitle, { color: colors.foreground }]}>No saved sessions yet</Text>
          <Text style={[styles.emptySubtext, { color: colors.mutedForeground }]}>
            Tap the bookmark icon on any session under All sessions to save it here for quick access.
          </Text>
        </View>
      ) : (
        <>
          <Text style={[styles.savedCount, { color: colors.mutedForeground }]}>
            {savedIds.size} session{savedIds.size !== 1 ? "s" : ""} saved
          </Text>
          {ceTotal !== null && (
            <Text style={[styles.savedCount, { color: colors.foreground, marginTop: -4, fontWeight: "600" }]}>
              {formatCeHours(ceTotal)} COPE CE hour{ceTotal === 1 ? "" : "s"}
            </Text>
          )}
          {!isLoaded && savedSessions.length === 0 && (
            <Text style={{ color: colors.mutedForeground }}>Loading saved sessions…</Text>
          )}
          {byDay.map(({ day, sessions }) => (
            <View key={day}>
              <Text style={[styles.dayHeader, { color: colors.primary }]}>{day}</Text>
              {sessions.map((session) => (
                <SessionCard key={session.id} session={session} />
              ))}
            </View>
          ))}
          {missingIds.map((id) => (
            <MissingSessionCard key={id} sessionId={id} />
          ))}
        </>
      )}

      <View style={styles.ceBlock}>
        <Pressable
          onPress={() => void openOeTracker()}
          accessibilityRole="button"
          accessibilityLabel="Scan for CE in OE Tracker"
          style={({ pressed }) => [
            styles.ceButton,
            { backgroundColor: colors.primary + "15", borderColor: colors.primary, opacity: pressed ? 0.75 : 1 },
          ]}
        >
          <Ionicons name="qr-code-outline" size={18} color={colors.primary} />
          <Text style={[styles.ceButtonText, { color: colors.primary }]}>Scan for CE</Text>
          <Ionicons name="open-outline" size={14} color={colors.primary} style={{ marginLeft: "auto" }} />
        </Pressable>
        <Text style={[styles.ceHint, { color: colors.mutedForeground }]}>
          Opens OE Tracker. Log in there and scan the code shown at the end of each session.
        </Text>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { paddingHorizontal: 16, flexGrow: 1 },
  emptyState: { alignItems: "center", justifyContent: "center", paddingTop: 48, paddingBottom: 24, gap: 12, paddingHorizontal: 32 },
  emptyTitle: { fontSize: 18, fontWeight: "700", marginTop: 8 },
  emptySubtext: { fontSize: 14, textAlign: "center", lineHeight: 22 },
  savedCount: { fontSize: 13, marginBottom: 12, marginTop: 4 },
  dayHeader: { fontSize: 13, fontWeight: "700", textTransform: "uppercase", letterSpacing: 0.8, marginBottom: 8, marginTop: 8 },
  ceBlock: { gap: 8, marginTop: 16 },
  ceButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 1,
  },
  ceButtonText: { fontSize: 15, fontWeight: "600" },
  ceHint: { fontSize: 12, lineHeight: 18 },
});
