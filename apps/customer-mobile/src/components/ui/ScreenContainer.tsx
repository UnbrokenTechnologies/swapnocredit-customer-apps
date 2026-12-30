import React from "react";
import {
  KeyboardAvoidingView,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type ViewStyle,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { WifiOff } from "lucide-react-native";
import { colors, spacing } from "@/theme/tokens";
import { useNetwork } from "@/contexts/NetworkContext";
import { useI18n } from "@/i18n";

interface ScreenContainerProps {
  children: React.ReactNode;
  scroll?: boolean;
  refreshing?: boolean;
  onRefresh?: () => void;
  contentStyle?: ViewStyle;
  edges?: ("top" | "bottom" | "left" | "right")[];
}

export function OfflineBanner() {
  const { isConnected, isInternetReachable } = useNetwork();
  const { t } = useI18n();
  if (isConnected && isInternetReachable) return null;

  return (
    <View style={styles.offlineBanner} accessibilityRole="alert">
      <WifiOff size={16} color={colors.warning} />
      <Text style={styles.offlineText}>{t.common.offlineBanner}</Text>
    </View>
  );
}

export function ScreenContainer({
  children,
  scroll = true,
  refreshing = false,
  onRefresh,
  contentStyle,
  edges = ["left", "right"],
}: ScreenContainerProps) {
  const inner = (
    <View style={[styles.tabletBound, contentStyle]}>{children}</View>
  );

  return (
    <SafeAreaView style={styles.safeArea} edges={edges}>
      <OfflineBanner />
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        {scroll ? (
          <ScrollView
            style={styles.flex}
            contentContainerStyle={styles.scrollContent}
            keyboardShouldPersistTaps="handled"
            refreshControl={
              onRefresh ? (
                <RefreshControl
                  refreshing={refreshing}
                  onRefresh={onRefresh}
                  tintColor={colors.navy800}
                  colors={[colors.navy800]}
                />
              ) : undefined
            }
          >
            {inner}
          </ScrollView>
        ) : (
          <View style={[styles.flex, styles.scrollContent]}>{inner}</View>
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.background,
  },
  flex: {
    flex: 1,
  },
  scrollContent: {
    padding: spacing.lg,
    paddingBottom: spacing.xxxl,
    alignItems: "center",
  },
  tabletBound: {
    width: "100%",
    maxWidth: 720,
    gap: spacing.md,
  },
  offlineBanner: {
    backgroundColor: colors.warningBg,
    borderBottomWidth: 1,
    borderBottomColor: "#FDE68A",
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
  },
  offlineText: {
    flex: 1,
    color: colors.warning,
    fontSize: 12,
    fontWeight: "600",
  },
});
