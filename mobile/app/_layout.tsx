import {
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_700Bold,
  useFonts,
} from "@expo-google-fonts/inter";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Stack } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import React, { useEffect } from "react";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { KeyboardProvider } from "react-native-keyboard-controller";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { ErrorBoundary } from "@/components/ErrorBoundary";
import { AuthProvider, useAuth } from "@/context/AuthContext";
import { GroupProvider } from "@/context/GroupContext";
import { usePushNotifications } from "@/hooks/usePushNotifications";

SplashScreen.preventAutoHideAsync();

const queryClient = new QueryClient();

/** Registers the device push token with Django once the user is authenticated. */
function PushNotificationSetup() {
  const { user, authenticatedRequest } = useAuth();

  const handleToken = React.useCallback(
    async (token: string) => {
      if (!user) return;
      try {
        await authenticatedRequest("/auth/push-token/", {
          method: "POST",
          body: JSON.stringify({ expo_push_token: token }),
        });
      } catch {
        // Non-critical — silently ignore
      }
    },
    [user, authenticatedRequest],
  );

  usePushNotifications(handleToken);
  return null;
}

function RootLayoutNav() {
  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="index" />
      <Stack.Screen name="(tabs)" />
      <Stack.Screen name="auth/login" />
      <Stack.Screen name="auth/register" />
      <Stack.Screen name="auth/forgot-password" />
      <Stack.Screen name="notifications" options={{ presentation: "modal" }} />
      <Stack.Screen name="chat" options={{ presentation: "modal" }} />
      <Stack.Screen name="contribute" options={{ presentation: "modal" }} />
      <Stack.Screen name="loan-request" options={{ presentation: "modal" }} />
      <Stack.Screen name="repay" options={{ presentation: "modal" }} />
      <Stack.Screen name="statements" />
    </Stack>
  );
}

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
  });

  useEffect(() => {
    if (fontsLoaded || fontError) {
      SplashScreen.hideAsync();
    }
  }, [fontsLoaded, fontError]);

  if (!fontsLoaded && !fontError) return null;

  return (
    <SafeAreaProvider>
      <ErrorBoundary>
        <QueryClientProvider client={queryClient}>
          <GestureHandlerRootView style={{ flex: 1 }}>
            <KeyboardProvider>
              <AuthProvider>
                  <PushNotificationSetup />
                <GroupProvider>
                  <RootLayoutNav />
                </GroupProvider>
              </AuthProvider>
            </KeyboardProvider>
          </GestureHandlerRootView>
        </QueryClientProvider>
      </ErrorBoundary>
    </SafeAreaProvider>
  );
}
