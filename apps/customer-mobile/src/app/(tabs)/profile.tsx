import React, { useCallback } from "react";
import { Linking, Pressable, StyleSheet, Text, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import { Bell, ChevronRight, HelpCircle, KeyRound, Link2, LogOut, ShieldCheck } from "lucide-react-native";
import { ScreenContainer } from "@/components/ui/ScreenContainer";
import { Card, PrimaryButton, SkeletonBox, StatusBadge } from "@/components/ui/Primitives";
import { LanguageToggle } from "@/components/ui/LanguageToggle";
import { useAuth } from "@/contexts/AuthContext";
import { useI18n } from "@/i18n";
import { fetchCustomerMemberProfile, fetchSiteSettings, upsertCustomerProfile } from "@/lib/api";
import { appEnv } from "@/lib/env";
import { colors, spacing } from "@/theme/tokens";

export default function ProfileTabScreen() {
  const router = useRouter();
  const { user, signOut, sendPasswordReset } = useAuth();
  const { t } = useI18n();

  const profileQ = useQuery({
    queryKey: ["member-profile", user?.id],
    enabled: Boolean(user?.id),
    queryFn: fetchCustomerMemberProfile,
  });

  const settingsQ = useQuery({
    queryKey: ["site-settings"],
    queryFn: fetchSiteSettings,
  });

  useFocusEffect(
    useCallback(() => {
      void profileQ.refetch();
    }, [profileQ])
  );

  const prof = profileQ.data?.profile;
  const link = profileQ.data?.member_link;
  const req = profileQ.data?.latest_link_request;
  const hasFullKyc = Boolean(
    link && link.has_photo && link.has_signature && link.has_aadhaar && link.has_pan && link.has_bank_proof
  );

  const handleLanguageSync = async (lang: "en" | "bn") => {
    if (!prof?.full_name) return;
    await upsertCustomerProfile({
      fullName: prof.full_name,
      phone: prof.phone,
      address: prof.address,
      preferredLanguage: lang,
    }).catch(() => undefined);
  };

  return (
    <ScreenContainer refreshing={profileQ.isRefetching} onRefresh={() => void profileQ.refetch()}>
      {profileQ.isPending ? (
        <SkeletonBox height={140} />
      ) : (
        <Card>
          <View style={styles.rowBetween}>
            <View style={styles.flexOne}>
              <Text style={styles.name}>{link?.full_name ?? prof?.full_name ?? user?.email}</Text>
              <Text style={styles.mutedText}>{prof?.email ?? user?.email}</Text>
              <Text style={styles.mutedText}>Phone: {link?.phone ?? prof?.phone ?? "Not provided"}</Text>
            </View>
            <StatusBadge
              label={
                link
                  ? hasFullKyc
                    ? t.home.kycVerified
                    : t.home.memberProfileActive
                  : req?.status === "pending"
                    ? "Link Pending"
                    : "Unlinked"
              }
              tone={link ? (hasFullKyc ? "success" : "info") : req?.status === "pending" ? "warning" : "neutral"}
            />
          </View>

          {link ? (
            <View style={styles.kycBox}>
              <Text style={styles.sectionTitle}>
                {hasFullKyc ? "Verified Member & Masked KYC" : "Member Profile Details"}
              </Text>
              <Text style={styles.mutedText}>Member Code: {link.member_code ?? "—"}</Text>
              <Text style={styles.mutedText}>Branch: {link.branch_name ?? "—"}</Text>
              <Text style={styles.mutedText}>Aadhaar: {link.masked_aadhaar ?? "—"}</Text>
              <Text style={styles.mutedText}>PAN: {link.masked_pan ?? "—"}</Text>
              <Text style={styles.mutedText}>
                Bank: {link.bank_name ?? "—"} · {link.masked_account ?? "—"} ({link.ifsc_code ?? "—"})
              </Text>
            </View>
          ) : null}
        </Card>
      )}

      <Card>
        <View style={styles.rowBetween}>
          <Text style={styles.sectionTitle}>{t.profile.language}</Text>
          <LanguageToggle onChanged={(lang) => void handleLanguageSync(lang)} />
        </View>
      </Card>

      <Card>
        <MenuRow
          icon={<Bell size={20} color={colors.navy800} />}
          label={t.profile.notificationsInbox}
          onPress={() => router.push("/(protected)/inbox")}
        />
        {!link ? (
          <MenuRow
            icon={<Link2 size={20} color={colors.navy800} />}
            label={t.profile.linkExisting}
            onPress={() => router.push("/(protected)/link-member")}
          />
        ) : null}
        <MenuRow
          icon={<KeyRound size={20} color={colors.navy800} />}
          label={t.profile.changePassword}
          onPress={() => {
            if (user?.email) void sendPasswordReset(user.email);
          }}
        />
        <MenuRow
          icon={<ShieldCheck size={20} color={colors.navy800} />}
          label={`${t.profile.privacyNotice} / ${t.profile.deletionRequest}`}
          onPress={() => router.push("/(protected)/legal")}
        />
        <MenuRow
          icon={<HelpCircle size={20} color={colors.navy800} />}
          label={t.home.getHelpCta}
          onPress={() => {
            const email = settingsQ.data?.company_email || appEnv.supportEmail;
            void Linking.openURL(`mailto:${email}?subject=Swapno%20Credit%20Support`);
          }}
        />
      </Card>

      <PrimaryButton
        label={t.auth.signOut}
        variant="danger"
        icon={<LogOut size={18} color={colors.white} />}
        onPress={() => void signOut()}
      />
    </ScreenContainer>
  );
}

function MenuRow({
  icon,
  label,
  onPress,
}: {
  icon: React.ReactNode;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable onPress={onPress} style={styles.menuRow}>
      {icon}
      <Text style={styles.menuLabel}>{label}</Text>
      <ChevronRight size={18} color={colors.textMuted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  rowBetween: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: spacing.sm,
  },
  flexOne: {
    flex: 1,
    gap: 2,
  },
  name: {
    fontSize: 18,
    fontWeight: "800",
    color: colors.textPrimary,
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: "700",
    color: colors.textPrimary,
  },
  mutedText: {
    fontSize: 13,
    color: colors.textSecondary,
    lineHeight: 19,
  },
  kycBox: {
    marginTop: spacing.sm,
    paddingTop: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
    gap: 3,
  },
  menuRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    minHeight: 48,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  menuLabel: {
    flex: 1,
    fontSize: 15,
    fontWeight: "600",
    color: colors.textPrimary,
  },
});
