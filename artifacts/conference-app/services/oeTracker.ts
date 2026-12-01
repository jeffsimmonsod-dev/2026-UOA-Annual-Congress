import { Linking, Platform } from "react-native";

const IOS_STORE = "https://apps.apple.com/app/id533351358";
const ANDROID_MARKET = "market://details?id=com.saritasa.arbo.oetracker";
const ANDROID_HTTPS = "https://play.google.com/store/apps/details?id=com.saritasa.arbo.oetracker";

export async function openOeTracker(): Promise<void> {
  if (Platform.OS === "android") {
    try {
      const supported = await Linking.canOpenURL(ANDROID_MARKET);
      if (supported) {
        await Linking.openURL(ANDROID_MARKET);
        return;
      }
    } catch {
      // Fall through to the https Play Store page.
    }
    await Linking.openURL(ANDROID_HTTPS);
    return;
  }
  await Linking.openURL(IOS_STORE);
}
