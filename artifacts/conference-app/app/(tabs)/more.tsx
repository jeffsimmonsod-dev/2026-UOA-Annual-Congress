import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import React from "react";
import {
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import conferenceConfig from "@/conference.config";
import { useColors } from "@/hooks/useColors";
import { useConference } from "@/hooks/useConference";
import SupportCard from "@/components/SupportCard";
import { useExhibitor } from "@/context/ExhibitorContext";
import { useTabletLayout } from "@/hooks/useTabletLayout";
import event from "@event";

interface MenuItem {
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  color: string;
  route?: string;
  action?: () => void;
  description: string;
  /** false hides the item (feature not configured for this event). */
  enabled?: boolean;
}

const useMenuItems = (): MenuItem[] => {
  const conf = useConference();
  const { session: exhibitorSession } = useExhibitor();
  const items: MenuItem[] = [
    {
      label: "Exhibit Hall",
      enabled: !!event.content.exhibitHall,
      icon: "storefront-outline" as keyof typeof Ionicons.glyphMap,
      color: "#f59e0b",
      route: "/exhibit-hall",
      description: "Booth passport & raffle entry",
    },
    {
      label: "Attendee Directory",
      icon: "people-outline" as keyof typeof Ionicons.glyphMap,
      color: "#0ea5e9",
      route: "/badge/directory",
      description: "Attendees who claimed their badge",
    },
    {
      label: "My Notes",
      icon: "create-outline" as keyof typeof Ionicons.glyphMap,
      color: "#6366f1",
      route: "/my-notes",
      description: "Session notes organized by day",
    },
    {
      label: "Speakers",
      icon: "person-circle-outline",
      color: "#6366f1",
      route: "/speakers",
      description: "Faculty & course presenters",
    },
    {
      label: "Sponsors & Exhibitors",
      icon: "ribbon-outline",
      color: "#f59e0b",
      route: "/sponsors",
      description: "Partners & exhibitor hall",
    },
    {
      label: "Updates",
      icon: "notifications-outline",
      color: "#ef4444",
      route: "/updates",
      description: "Announcements & alerts",
    },
    {
      label: "Venue Info & Maps",
      icon: "location-outline",
      color: "#14b8a6",
      route: "/venue",
      description: event.content.venue.name,
    },
    {
      label: "FAQ",
      icon: "help-circle-outline",
      color: "#10b981",
      route: "/faq",
      description: "Frequently asked questions",
    },
    {
      label: "Privacy and Data",
      enabled: !!event.content.privacyAndData,
      icon: "lock-closed-outline" as keyof typeof Ionicons.glyphMap,
      color: "#64748b",
      route: "/privacy-and-data",
      description: "What is kept, when it's deleted, and who to ask",
    },
    {
      label: "Conference Website",
      icon: "globe-outline",
      color: "#8b5cf6",
      action: () => Linking.openURL(conf.websiteUrl),
      description: conf.websiteLabel,
    },
    {
      // Exhibitor mode lives in More, not on the center button (Release 2 spec 4.3, 6.2).
      label: exhibitorSession ? "Exhibitor Leads" : "Exhibitor Login",
      icon: "briefcase-outline" as keyof typeof Ionicons.glyphMap,
      color: "#0f766e",
      route: exhibitorSession ? "/exhibitor" : "/exhibitor/login",
      description: exhibitorSession ? exhibitorSession.companyName : "For exhibitor staff: scan attendee badges",
    },
    {
      label: "Business Meeting Voting",
      enabled: !!event.content.voting,
      icon: "checkbox-outline" as keyof typeof Ionicons.glyphMap,
      color: conferenceConfig.primaryColor,
      route: "/voting",
      description: "Officer slate & board trustee vote",
    },
  ];
  return items.filter((item) => item.enabled !== false);
};

export default function MoreScreen() {
  const colors = useColors();
  const conf = useConference();
  const insets = useSafeAreaInsets();
  const { contentStyle } = useTabletLayout();
  const menuItems = useMenuItems();

  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={[
        styles.container,
        {
          paddingTop: insets.top,
          paddingBottom: insets.bottom + 100,
        },
        contentStyle,
      ]}
      showsVerticalScrollIndicator={false}
    >
      <View style={[styles.conferenceTag, { backgroundColor: colors.accent }]}>
        <Ionicons name={conf.brandIcon as keyof typeof Ionicons.glyphMap} size={14} color={colors.primary} />
        <Text style={[styles.conferenceTagText, { color: colors.primary }]}>
          {conf.conferenceName} · {conf.dates}
        </Text>
      </View>

      <View style={[styles.menuCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
        {menuItems.map((item, index) => (
          <Pressable
            key={item.label}
            onPress={() => {
              if (item.action) {
                item.action();
              } else if (item.route) {
                router.push(item.route as any);
              }
            }}
            style={({ pressed }) => [
              styles.menuItem,
              index < menuItems.length - 1 && {
                borderBottomWidth: StyleSheet.hairlineWidth,
                borderBottomColor: colors.border,
              },
              pressed && { backgroundColor: colors.muted },
            ]}
          >
            <View
              style={[styles.menuIcon, { backgroundColor: item.color + "18" }]}
            >
              <Ionicons name={item.icon} size={20} color={item.color} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.menuLabel, { color: colors.foreground }]}>
                {item.label}
              </Text>
              <Text style={[styles.menuDesc, { color: colors.mutedForeground }]}>
                {item.description}
              </Text>
            </View>
            <Ionicons
              name={item.action ? "open-outline" : "chevron-forward"}
              size={16}
              color={colors.mutedForeground}
            />
          </Pressable>
        ))}
      </View>

      <SupportCard />

      <View
        style={[styles.contactCard, { backgroundColor: colors.primary + "10", borderColor: colors.primary + "30" }]}
      >
        <Text style={[styles.contactTitle, { color: colors.foreground }]}>
          Need Help?
        </Text>
        <Text style={[styles.contactText, { color: colors.mutedForeground }]}>
          Contact {conf.contactName} at the {conf.organizationName}:{"\n"}
          <Text
            style={{ color: colors.primary }}
            onPress={() => Linking.openURL(`tel:${conf.contactPhone}`)}
          >
            {conf.contactPhone}
          </Text>
          {" · "}
          <Text
            style={{ color: colors.primary }}
            onPress={() => Linking.openURL(`mailto:${conf.contactEmail}`)}
          >
            {conf.contactEmail}
          </Text>
        </Text>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: 16,
    gap: 16,
  },
  conferenceTag: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    alignSelf: "flex-start",
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
  },
  conferenceTagText: {
    fontSize: 12,
    fontWeight: "600",
  },
  menuCard: {
    borderRadius: 16,
    borderWidth: 1,
    overflow: "hidden",
  },
  menuItem: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 14,
    gap: 14,
  },
  menuIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  menuLabel: {
    fontSize: 15,
    fontWeight: "600",
  },
  menuDesc: {
    fontSize: 12,
    marginTop: 1,
  },
  contactCard: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 16,
    gap: 8,
  },
  contactTitle: {
    fontSize: 15,
    fontWeight: "700",
  },
  contactText: {
    fontSize: 13,
    lineHeight: 22,
  },
});
