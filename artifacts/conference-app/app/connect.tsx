import { router } from "expo-router";
import React, { useEffect, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import ActionRow from "@/components/ActionRow";
import { useBadge } from "@/context/BadgeContext";
import { useExhibitor } from "@/context/ExhibitorContext";
import { useColors } from "@/hooks/useColors";
import { levelInWords } from "@/utils/privacy";
import event from "@event";

/**
 * Opened by the round center button in the bottom bar (Release 2 spec 4.1 and
 * 4.3). Shown as a sheet on top of the tabs; it is not a swipe page.
 * - Not claimed: "Claim your badge" (scan or type) and "Scan a booth code".
 * - Claimed: My QR, Scan someone, Privacy, Attendee directory, People I've
 *   scanned, People who scanned me.
 * Never shows an error before claiming, only the claim prompt (spec 4.5).
 */
export default function ConnectScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { loaded, badge, released, acknowledgeReleased } = useBadge();
  const { session: exhibitor } = useExhibitor();
  // Keep the "released" note on screen while this sheet is open.
  const [showReleased] = useState(released);
  useEffect(() => {
    if (released) acknowledgeReleased();
  }, [released, acknowledgeReleased]);

  const go = (href: Parameters<typeof router.push>[0]) => router.push(href);
  const me = badge?.me;

  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={[styles.container, { paddingBottom: insets.bottom + 24 }]}
    >
      {showReleased && !badge ? (
        <View style={[styles.note, { backgroundColor: "#f59e0b15", borderColor: "#f59e0b40" }]}>
          <Text style={[styles.noteText, { color: colors.foreground }]}>
            Your badge was reset at the registration desk, so this phone was signed out of it. Claim it again to keep using these features.
          </Text>
        </View>
      ) : null}

      {!loaded ? null : !me ? (
        <ActionRow
          icon="qr-code-outline"
          title="Claim your badge"
          subtitle="Scan the QR on your badge, or type its code"
          onPress={() => go("/badge/claim")}
          primary
        />
      ) : (
        <>
          <View style={[styles.who, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <Text style={[styles.whoName, { color: colors.foreground }]}>{`${me.firstName} ${me.lastName}`.trim()}</Text>
            <Text style={[styles.whoLevel, { color: colors.mutedForeground }]}>{levelInWords(me.privacyLevel)}</Text>
          </View>
          {!me.privacyConfirmed ? (
            <ActionRow
              icon="shield-checkmark-outline"
              title="Finish: choose your privacy"
              subtitle="One last step before your badge is ready"
              onPress={() => go({ pathname: "/badge/privacy", params: { step: "consent" } })}
              primary
            />
          ) : null}
          <ActionRow icon="qr-code-outline" title="My QR" subtitle="Let people scan what you share" onPress={() => go("/badge/my-qr")} primary={me.privacyConfirmed} />
          <ActionRow icon="scan-outline" title="Scan someone" subtitle="See what another attendee shares" onPress={() => go("/badge/scan")} />
          <ActionRow icon="shield-outline" title="Privacy" subtitle="Who can see what, and your details" onPress={() => go("/badge/privacy")} />
          <ActionRow icon="people-outline" title="Attendee directory" subtitle="Find attendees who share their name" onPress={() => go("/badge/directory")} />
          <ActionRow icon="bookmark-outline" title="People I've scanned" subtitle="Saved on this phone" onPress={() => go("/badge/my-people")} />
          <ActionRow icon="eye-outline" title="People who scanned me" subtitle="Exhibitors and attendees" onPress={() => go("/badge/scanned-me")} />
        </>
      )}

      {exhibitor ? (
        // Exhibitor staff signed in (More > Exhibitor login) also get this (spec 4.3).
        <ActionRow
          icon="briefcase-outline"
          title="Scan a lead"
          subtitle={exhibitor.companyName}
          onPress={() => go(exhibitor.agreementAccepted ? "/exhibitor/scan" : "/exhibitor/agreement")}
        />
      ) : null}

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
  note: { borderWidth: 1, borderRadius: 12, padding: 12 },
  noteText: { fontSize: 14, lineHeight: 20 },
  who: { borderWidth: 1, borderRadius: 16, padding: 16, gap: 4 },
  whoName: { fontSize: 18, fontWeight: "800" },
  whoLevel: { fontSize: 13 },
});
