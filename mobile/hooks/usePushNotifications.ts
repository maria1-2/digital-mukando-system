import Constants, { ExecutionEnvironment } from "expo-constants";
import { router } from "expo-router";
import { Platform } from "react-native";
import { useEffect, useRef } from "react";

// expo-notifications remote push support was removed from Expo Go in SDK 53.
// We use lazy require() instead of a static import so the module never loads
// (and never fires its module-level side effects) when running inside Expo Go.
const isExpoGo =
  Constants.executionEnvironment === ExecutionEnvironment.StoreClient;

/**
 * Registers the device for Expo push notifications, returns the Expo push token,
 * and sets up foreground notification behaviour.
 *
 * Also listens for notification taps and navigates to the correct screen using
 * the `data.screen` and `data.loanId` fields sent in the push payload.
 *
 * Call this once inside AuthProvider (or RootLayout) after the user is logged in.
 * Pass `onRegisterToken` to forward the token to your Django backend.
 */
export function usePushNotifications(
  onRegisterToken: (token: string) => void,
) {
  const registered = useRef(false);

  useEffect(() => {
    if (isExpoGo) return; // push not supported in Expo Go (SDK 53+)
    if (registered.current) return;
    registered.current = true;

    // Lazy require prevents module-level side effects from running in Expo Go
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const Notifications = require("expo-notifications") as typeof import("expo-notifications");

    // Show alerts/badges/sounds while the app is in the foreground
    Notifications.setNotificationHandler({
      handleNotification: async () => ({
        shouldShowAlert: true,
        shouldPlaySound: true,
        shouldSetBadge: true,
        shouldShowBanner: true,
        shouldShowList: true,
      }),
    });

    void registerForPushNotifications(onRegisterToken, Notifications);

    // Navigate to the correct screen when the user taps a notification.
    const tapSubscription = Notifications.addNotificationResponseReceivedListener(
      (response) => {
        const data = response.notification.request.content.data as Record<string, string> | undefined;
        if (!data) return;
        const screen = data.screen;
        if (screen === "repay" && data.loanId) {
          router.push({ pathname: "/repay", params: { loanId: data.loanId } });
        } else if (screen === "notifications") {
          router.push("/notifications");
        } else if (screen === "loan-request") {
          router.push("/loan-request");
        } else if (screen === "contribute") {
          router.push("/contribute");
        }
      },
    );

    return () => {
      tapSubscription.remove();
    };
  }, [onRegisterToken]);
}

async function registerForPushNotifications(
  onToken: (token: string) => void,
  Notifications: typeof import("expo-notifications"),
) {
  // Android requires a notification channel
  if (Platform.OS === "android") {
    await Notifications.setNotificationChannelAsync("default", {
      name: "Mukando Notifications",
      importance: Notifications.AndroidImportance.MAX,
      vibrationPattern: [0, 250, 250, 250],
      lightColor: "#0d6e4a",
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
      showBadge: true,
      enableLights: true,
      enableVibrate: true,
    });
  }

  const { status: existingStatus } = await Notifications.getPermissionsAsync();
  let finalStatus = existingStatus;

  if (existingStatus !== "granted") {
    const { status } = await Notifications.requestPermissionsAsync();
    finalStatus = status;
  }

  if (finalStatus !== "granted") {
    // User denied — silently skip, push just won't work
    return;
  }

  const tokenData = await Notifications.getExpoPushTokenAsync({
    projectId: "177d10ca-ad1c-4e6c-86f6-2c66aaacfb20", // from app.json extra.eas.projectId
  });

  onToken(tokenData.data);
}
