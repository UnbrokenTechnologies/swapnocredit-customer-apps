import React from "react";
import { Image, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { ShieldCheck, Eye, FileCheck } from "lucide-react-native";
import { ScreenContainer } from "@/components/ui/ScreenContainer";
import { Card, PrimaryButton } from "@/components/ui/Primitives";
import { LanguageToggle } from "@/components/ui/LanguageToggle";
import { colors, radius, spacing } from "@/theme/tokens";
import { useI18n } from "@/i18n";
import { isSupabaseConfigured } from "@/lib/env";

export default function WelcomeScreen() {
  const router = useRouter();
  const { t } = useI18n();

  return (
    <ScreenContainer edges={["top", "bottom", "left", "right"]}>
      <View style={styles.topRow}>
        <LanguageToggle />
      </View>

      <View style={styles.heroCard}>
        <Image
          // eslint-disable-next-line @typescript-eslint/no-require-imports
          source={require("../../../assets/branding/swapno-credit-logo.png")}
          style={styles.logo}
          resizeMode="contain"
          accessibilityLabel="Swapno Credit logo"
        />
        <Text style={styles.title}>{t.auth.welcomeTitle}</Text>
        <Text style={styles.subtitle}>{t.auth.welcomeSubtitle}</Text>
      </View>

      {!isSupabaseConfigured ? (
        <Card style={styles.configWarn}>
          <Text style={styles.configTitle}>Supabase Environment Not Configured</Text>
          <Text style={styles.configText}>
            Copy `.env.example` to `.env` and set `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` to connect to your Swapno Credit Supabase project.
          </Text>
        </Card>
      ) : null}

      <Card>
        <FeatureRow
          icon={<FileCheck size={20} color={colors.green600} />}
          text="Transparent loan cost preview before you submit"
        />
        <FeatureRow
          icon={<ShieldCheck size={20} color={colors.navy800} />}
          text="Private KYC & live camera verification reviewed by staff"
        />
        <FeatureRow
          icon={<Eye size={20} color={colors.green600} />}
          text="View-only EMI schedule, recorded payments & PDF receipts"
        />
      </Card>

      <View style={styles.ctaGroup}>
        <PrimaryButton
          label={t.auth.signIn}
          variant="primary"
          onPress={() => router.push("/(auth)/sign-in")}
        />
        <PrimaryButton
          label={t.auth.register}
          variant="accent"
          onPress={() => router.push("/(auth)/register")}
        />
      </View>

      <Text style={styles.viewOnlyNote}>{t.common.viewOnlyNotice}</Text>
    </ScreenContainer>
  );
}

function FeatureRow({ icon, text }: { icon: React.ReactNode; text: string }) {
  return (
    <View style={styles.featureRow}>
      {icon}
      <Text style={styles.featureText}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  topRow: {
    flexDirection: "row",
    justifyContent: "flex-end",
  },
  heroCard: {
    backgroundColor: colors.navy900,
    borderRadius: radius.xl,
    padding: spacing.xxl,
    alignItems: "center",
    gap: spacing.md,
  },
  logo: {
    width: 150,
    height: 92,
    backgroundColor: colors.white,
    borderRadius: radius.md,
    padding: spacing.xs,
  },
  title: {
    color: colors.white,
    fontSize: 22,
    fontWeight: "800",
    textAlign: "center",
  },
  subtitle: {
    color: "#E2E8F0",
    fontSize: 14,
    lineHeight: 20,
    textAlign: "center",
  },
  configWarn: {
    backgroundColor: colors.warningBg,
    borderColor: "#FDE68A",
  },
  configTitle: {
    color: colors.warning,
    fontWeight: "700",
    fontSize: 14,
  },
  configText: {
    color: colors.textPrimary,
    fontSize: 13,
    lineHeight: 18,
  },
  featureRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    paddingVertical: 4,
  },
  featureText: {
    flex: 1,
    color: colors.textPrimary,
    fontSize: 14,
    fontWeight: "500",
  },
  ctaGroup: {
    gap: spacing.md,
    marginTop: spacing.xs,
  },
  viewOnlyNote: {
    textAlign: "center",
    color: colors.textMuted,
    fontSize: 12,
    lineHeight: 18,
  },
});
