import {
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_700Bold,
  useFonts,
} from "@expo-google-fonts/inter";
import { Ionicons } from "@expo/vector-icons";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Stack } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import React, { useEffect } from "react";
import { Platform } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { KeyboardProvider } from "react-native-keyboard-controller";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { ErrorBoundary } from "@/components/ErrorBoundary";
import { PreviewSafeArea } from "@/components/PreviewSafeArea";
import OnboardingModal from "@/components/OnboardingModal";
import NotificationPromptModal from "@/components/NotificationPromptModal";
import { BadgeProvider } from "@/context/BadgeContext";
import { ConferenceDataProvider } from "@/context/ConferenceDataContext";
import { ExhibitorProvider } from "@/context/ExhibitorContext";
import { ProfileProvider } from "@/context/ProfileContext";
import { ScheduleProvider } from "@/context/ScheduleContext";
import { ThemeProvider } from "@/context/ThemeContext";
import { useColors } from "@/hooks/useColors";
import { startPushRegistrationSync } from "@/services/pushNotifications";


SplashScreen.preventAutoHideAsync();

const queryClient = new QueryClient();

function RootLayoutNav() {
  const colors = useColors();
  return (
    <Stack
      screenOptions={{
        headerBackTitle: "Back",
        headerStyle: { backgroundColor: colors.background },
        headerTintColor: colors.foreground,
        headerShadowVisible: false,
      }}
    >
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="exhibit-hall" options={{ headerShown: false }} />
      {/* Opened from Home/More. They live outside (tabs) so the swipeable tab
          pager only contains the five bottom-bar tabs, and so the venue map's
          pan/zoom can never be mistaken for a tab swipe. URLs are unchanged. */}
      <Stack.Screen name="para" options={{ headerShown: false }} />
      <Stack.Screen name="speakers" options={{ headerShown: false }} />
      <Stack.Screen name="venue" options={{ headerShown: false }} />
      <Stack.Screen name="session/[id]" options={{ title: "Session" }} />
      <Stack.Screen name="speaker/[id]" options={{ title: "Speaker" }} />
      <Stack.Screen name="my-notes" options={{ headerShown: false }} />
      <Stack.Screen name="my-schedule" options={{ title: "My Schedule" }} />
      <Stack.Screen name="sponsors" options={{ title: "Sponsors" }} />
      <Stack.Screen name="updates" options={{ title: "Updates" }} />
      <Stack.Screen name="faq" options={{ title: "FAQ" }} />
      <Stack.Screen name="admin" options={{ title: "Send Announcement" }} />
      {/* Opened by the round center button in the bottom bar (Release 2). */}
      <Stack.Screen name="connect" options={{ title: "My badge", presentation: "modal" }} />
      <Stack.Screen name="badge/claim" options={{ title: "Claim your badge" }} />
      <Stack.Screen name="badge/my-qr" options={{ title: "My QR" }} />
      <Stack.Screen name="badge/privacy" options={{ title: "Privacy" }} />
      <Stack.Screen name="badge/scan" options={{ title: "Scan someone" }} />
      <Stack.Screen name="badge/directory" options={{ title: "Attendee directory" }} />
      <Stack.Screen name="badge/scanned-me" options={{ title: "People who scanned me" }} />
      <Stack.Screen name="badge/my-people" options={{ title: "People I've scanned" }} />
      <Stack.Screen name="exhibitor/index" options={{ title: "Exhibitor leads" }} />
      <Stack.Screen name="exhibitor/login" options={{ title: "Exhibitor login" }} />
      <Stack.Screen name="exhibitor/agreement" options={{ title: "Lead-Use Agreement" }} />
      <Stack.Screen name="exhibitor/scan" options={{ title: "Scan a lead" }} />
      <Stack.Screen name="privacy-and-data" options={{ title: "Privacy and data" }} />
    </Stack>
  );
}

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
    ...Ionicons.font,
  });
  // Keep the server's push token for this device fresh on every launch
  // (only if notifications were already allowed; never prompts).
  useEffect(() => startPushRegistrationSync(), []);

  useEffect(() => {
    if (fontsLoaded || fontError) {
      SplashScreen.hideAsync();
    }
  }, [fontsLoaded, fontError]);


  if (!fontsLoaded && !fontError) return null;

  return (
    <SafeAreaProvider>
      <PreviewSafeArea>
      <ThemeProvider>
        <ErrorBoundary>
          <QueryClientProvider client={queryClient}>
            <ConferenceDataProvider>
            <ProfileProvider>
              <ScheduleProvider>
                <BadgeProvider>
                <ExhibitorProvider>
                <GestureHandlerRootView style={{ flex: 1 }}>
                  <KeyboardProvider>
                    <RootLayoutNav />
                    <OnboardingModal />
                    {Platform.OS !== "web" && <NotificationPromptModal />}
                  </KeyboardProvider>
                </GestureHandlerRootView>
                </ExhibitorProvider>
                </BadgeProvider>
              </ScheduleProvider>
            </ProfileProvider>
          </ConferenceDataProvider>
          </QueryClientProvider>
        </ErrorBoundary>
      </ThemeProvider>
      </PreviewSafeArea>
    </SafeAreaProvider>
  );
}
