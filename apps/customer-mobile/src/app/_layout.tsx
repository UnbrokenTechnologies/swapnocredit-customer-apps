import React, { useEffect } from "react";
import { View, ActivityIndicator, StyleSheet } from "react-native";
import { Stack, useRootNavigationState, useRouter, useSegments } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AuthProvider, useAuth } from "@/contexts/AuthContext";
import { NetworkProvider } from "@/contexts/NetworkContext";
import { I18nProvider } from "@/i18n";
import { colors } from "@/theme/tokens";
import { supabase } from "@/lib/supabase";

void SplashScreen.preventAutoHideAsync();

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      gcTime: 5 * 60_000,
      retry: 1,
      refetchOnReconnect: true,
    },
  },
});

function AuthNavigationGate() {
  const { user, loading, isPasswordRecovery } = useAuth();
  const segments = useSegments();
  const router = useRouter();
  const rootNavigationState = useRootNavigationState();
  const isNavReady = Boolean(rootNavigationState?.key);

  useEffect(() => {
    const splashTimer = setTimeout(() => {
      void SplashScreen.hideAsync().catch(() => undefined);
    }, 5000);
    if (!loading) {
      clearTimeout(splashTimer);
      void SplashScreen.hideAsync().catch(() => undefined);
    }
    return () => clearTimeout(splashTimer);
  }, [loading]);

  // Tightly scoped Realtime subscription with query invalidation for live web-admin updates
  useEffect(() => {
    if (!user?.id) return;
    const channel = supabase
      .channel(`customer-live:${user.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "loan_applications" }, () => {
        void queryClient.invalidateQueries({ queryKey: ["applications", user.id] });
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "loans" }, () => {
        void queryClient.invalidateQueries({ queryKey: ["loans", user.id] });
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "loan_emi_schedule" }, () => {
        void queryClient.invalidateQueries({ queryKey: ["loan-detail", user.id] });
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "loan_payments" }, () => {
        void queryClient.invalidateQueries({ queryKey: ["loans", user.id] });
        void queryClient.invalidateQueries({ queryKey: ["loan-detail", user.id] });
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "customer_notifications" }, () => {
        void queryClient.invalidateQueries({ queryKey: ["notifications", user.id] });
      })
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [user?.id]);

  useEffect(() => {
    if (loading || !isNavReady) return;
    const segList = segments as string[];
    const inAuthGroup = segList[0] === "(auth)";
    const inEntryIndex = segList.length === 0 || segList[0] === "index";
    const authScreen = segList[1];

    if (isPasswordRecovery) {
      if (authScreen !== "reset-password") {
        router.replace("/(auth)/reset-password");
      }
      return;
    }

    if (!user) {
      if (!inAuthGroup) {
        router.replace("/(auth)/welcome");
      }
      return;
    }

    const isEmailVerified = Boolean(user.email_confirmed_at || user.confirmed_at);
    if (!isEmailVerified) {
      if (authScreen !== "verify-email") {
        router.replace("/(auth)/verify-email");
      }
      return;
    }

    if (inAuthGroup || inEntryIndex) {
      router.replace("/(tabs)/home");
    }
  }, [user, loading, isNavReady, isPasswordRecovery, segments, router]);

  return (
    <View style={styles.rootWrap}>
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="index" />
        <Stack.Screen name="(auth)" />
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="(apply)" />
        <Stack.Screen name="(protected)" />
      </Stack>
      {loading ? (
        <View style={styles.splashLoader}>
          <ActivityIndicator size="large" color={colors.white} />
        </View>
      ) : null}
    </View>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <QueryClientProvider client={queryClient}>
        <I18nProvider>
          <NetworkProvider>
            <AuthProvider>
              <AuthNavigationGate />
            </AuthProvider>
          </NetworkProvider>
        </I18nProvider>
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  rootWrap: {
    flex: 1,
  },
  splashLoader: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: colors.navy900,
    alignItems: "center",
    justifyContent: "center",
    zIndex: 99,
  },
});
