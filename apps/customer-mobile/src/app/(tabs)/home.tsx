import React, { useCallback, useMemo } from "react";
import { Image, Linking, Pressable, StyleSheet, Text, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import { Bell, ChevronRight, HelpCircle, Landmark, PlusCircle, ReceiptText } from "lucide-react-native";
import { ScreenContainer } from "@/components/ui/ScreenContainer";
import { Card, PrimaryButton, SkeletonBox, StatusBadge } from "@/components/ui/Primitives";
import { useAuth } from "@/contexts/AuthContext";
import { useI18n } from "@/i18n";
import {
  fetchCustomerApplications,
  fetchCustomerLoanDetail,
  fetchCustomerLoans,
  fetchCustomerMemberProfile,
  fetchCustomerNotifications,
  fetchSiteSettings,
} from "@/lib/api";
import { formatINR, formatSqlDate, formatTimestampIST, isScheduledLoan } from "@/domain/loanCalculations";
import { colors, radius, spacing } from "@/theme/tokens";
import { appEnv } from "@/lib/env";

export default function HomeScreen() {
  const router = useRouter();
  const { user } = useAuth();
  const { t, interpolate } = useI18n();

  const profileQ = useQuery({
    queryKey: ["member-profile", user?.id],
    enabled: Boolean(user?.id),
    queryFn: fetchCustomerMemberProfile,
  });

  const appsQ = useQuery({
    queryKey: ["applications", user?.id],
    enabled: Boolean(user?.id),
    queryFn: fetchCustomerApplications,
  });

  const loansQ = useQuery({
    queryKey: ["loans", user?.id],
    enabled: Boolean(user?.id),
    queryFn: fetchCustomerLoans,
  });

  const notifQ = useQuery({
    queryKey: ["notifications", user?.id],
    enabled: Boolean(user?.id),
    queryFn: fetchCustomerNotifications,
  });

  const settingsQ = useQuery({
    queryKey: ["site-settings"],
    queryFn: fetchSiteSettings,
  });

  const firstActiveLoan = useMemo(
    () => (loansQ.data ?? []).find((l) => l.status === "active") ?? null,
    [loansQ.data]
  );

  const activeDetailQ = useQuery({
    queryKey: ["loan-detail", user?.id, firstActiveLoan?.id],
    enabled: Boolean(user?.id && firstActiveLoan?.id),
    queryFn: () => fetchCustomerLoanDetail(firstActiveLoan!.id),
  });

  const refetchAll = useCallback(() => {
    void profileQ.refetch();
    void appsQ.refetch();
    void loansQ.refetch();
    void notifQ.refetch();
    if (firstActiveLoan?.id) void activeDetailQ.refetch();
  }, [profileQ, appsQ, loansQ, notifQ, activeDetailQ, firstActiveLoan?.id]);

  useFocusEffect(
    useCallback(() => {
      refetchAll();
    }, [refetchAll])
  );

  const displayName =
    profileQ.data?.member_link?.full_name ??
    profileQ.data?.profile?.full_name ??
    (user?.user_metadata?.full_name as string | undefined) ??
    user?.email?.split("@")[0] ??
    "Customer";

  const latestApp = appsQ.data?.[0] ?? null;
  const activeLoans = (loansQ.data ?? []).filter((l) => l.status === "active");
  const unreadNotifs = (notifQ.data ?? []).filter((n) => !n.read_at).length;

  const nextScheduleRow = useMemo(() => {
    const sched = activeDetailQ.data?.schedule ?? [];
    return sched.find((r) => r.status !== "paid") ?? null;
  }, [activeDetailQ.data?.schedule]);

  const recentPaidPayments = useMemo(
    () => (activeDetailQ.data?.payments ?? []).filter((p) => p.status === "paid").slice(0, 3),
    [activeDetailQ.data?.payments]
  );

  const isLoading = profileQ.isPending || loansQ.isPending;

  const openSupport = () => {
    const phone = settingsQ.data?.company_phone || appEnv.supportPhone;
    const email = settingsQ.data?.company_email || appEnv.supportEmail;
    if (phone) {
      void Linking.openURL(`tel:${phone.replace(/\s+/g, "")}`);
    } else if (email) {
      void Linking.openURL(`mailto:${email}?subject=Swapno%20Credit%20Customer%20Support`);
    }
  };

  return (
    <ScreenContainer refreshing={loansQ.isRefetching} onRefresh={refetchAll}>
      <View style={styles.brandHeader}>
        <View style={styles.brandLeft}>
          <Image
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            source={require("../../../assets/branding/swapno-credit-logo.png")}
            style={styles.headerLogo}
            resizeMode="contain"
          />
          <View style={styles.headerTextWrap}>
            <Text style={styles.greeting}>{interpolate(t.home.greeting, { name: displayName })}</Text>
            <Text style={styles.subline}>{settingsQ.data?.company_name ?? t.common.appName}</Text>
          </View>
        </View>
        <Pressable
          onPress={() => router.push("/(protected)/inbox")}
          accessibilityLabel="Notifications inbox"
          style={styles.inboxBtn}
        >
          <Bell size={22} color={colors.white} />
          {unreadNotifs > 0 ? (
            <View style={styles.badgeDot}>
              <Text style={styles.badgeDotText}>{unreadNotifs > 9 ? "9+" : unreadNotifs}</Text>
            </View>
          ) : null}
        </Pressable>
      </View>

      {isLoading ? (
        <>
          <SkeletonBox height={96} />
          <SkeletonBox height={120} />
        </>
      ) : (
        <>
          {/* Profile / KYC Linkage Card */}
          {(() => {
            const memberLink = profileQ.data?.member_link;
            const hasFullKyc = Boolean(
              memberLink &&
                memberLink.has_photo &&
                memberLink.has_signature &&
                memberLink.has_aadhaar &&
                memberLink.has_pan &&
                memberLink.has_bank_proof
            );
            return (
              <Card>
                <View style={styles.rowBetween}>
                  <Text style={styles.cardTitle}>{t.home.kycStatusTitle}</Text>
                  {memberLink ? (
                    <StatusBadge
                      label={hasFullKyc ? t.home.kycVerified : t.home.memberProfileActive}
                      tone={hasFullKyc ? "success" : "info"}
                    />
                  ) : profileQ.data?.latest_link_request?.status === "pending" ? (
                    <StatusBadge label={t.home.kycPendingLink} tone="warning" />
                  ) : (
                    <StatusBadge label={t.home.kycUnlinked} tone="neutral" />
                  )}
                </View>
                {memberLink ? (
                  <Text style={styles.mutedText}>
                    Member {memberLink.member_code ?? "Active"} · {memberLink.branch_name ?? "Branch Assigned"}
                  </Text>
                ) : (
                  <>
                    <Text style={styles.mutedText}>
                      Already borrowed at a Swapno Credit branch? Request verification to view your existing loans.
                    </Text>
                    <PrimaryButton
                      label={t.home.requestLinkCta}
                      variant="outline"
                      onPress={() => router.push("/(protected)/link-member")}
                    />
                  </>
                )}
              </Card>
            );
          })()}

          {/* Latest Application Card */}
          {latestApp ? (
            <Pressable onPress={() => router.push(`/(protected)/applications/${latestApp.id}`)}>
              <Card>
                <View style={styles.rowBetween}>
                  <Text style={styles.cardTitle}>{t.home.latestApplication}</Text>
                  <StatusBadge
                    label={latestApp.status.replace("_", " ").toUpperCase()}
                    tone={
                      latestApp.status === "approved"
                        ? "success"
                        : latestApp.status === "rejected"
                          ? "danger"
                          : latestApp.terms_revision_required || latestApp.workflow_state === "correction_requested"
                            ? "warning"
                            : "info"
                    }
                  />
                </View>
                <Text style={styles.amountBig}>{formatINR(latestApp.amount)}</Text>
                <View style={styles.rowBetween}>
                  <Text style={styles.mutedText}>
                    {latestApp.application_code ?? latestApp.id.slice(0, 8)} · {latestApp.loan_type.toUpperCase()}
                  </Text>
                  <ChevronRight size={18} color={colors.textMuted} />
                </View>
              </Card>
            </Pressable>
          ) : null}

          {/* Active Loans / First-Time State */}
          {activeLoans.length === 0 ? (
            <Card style={styles.firstTimeCard}>
              <Landmark size={28} color={colors.navy800} />
              <Text style={styles.cardTitle}>{t.home.firstTimeTitle}</Text>
              <Text style={styles.mutedText}>{t.home.firstTimeBody}</Text>
              <PrimaryButton
                label={t.home.applyCta}
                variant="accent"
                icon={<PlusCircle size={18} color={colors.white} />}
                onPress={() => router.push("/(tabs)/apply")}
              />
            </Card>
          ) : (
            <>
              {/* Next Due Card */}
              <Card style={styles.dueCard}>
                <Text style={styles.cardTitle}>{t.home.nextDueTitle}</Text>
                {firstActiveLoan && isScheduledLoan(firstActiveLoan.loan_type) ? (
                  nextScheduleRow ? (
                    <>
                      <Text style={styles.dueAmount}>{formatINR(nextScheduleRow.amount - nextScheduleRow.paid_amount)}</Text>
                      <Text style={styles.mutedText}>
                        Instalment #{nextScheduleRow.installment_no} · Due {formatSqlDate(nextScheduleRow.due_date)} ({firstActiveLoan.loan_code ?? ""})
                      </Text>
                    </>
                  ) : (
                    <Text style={styles.mutedText}>{t.home.noDueYet}</Text>
                  )
                ) : (
                  <Text style={styles.mutedText}>
                    {firstActiveLoan?.loan_code}: monthly interest is billed per your loan anniversary date. Open My Loans to inspect details.
                  </Text>
                )}
              </Card>

              {/* Open Loans List */}
              <Card>
                <View style={styles.rowBetween}>
                  <Text style={styles.cardTitle}>{t.home.openLoans} ({activeLoans.length})</Text>
                  <Pressable onPress={() => router.push("/(tabs)/loans")}>
                    <Text style={styles.linkText}>View All</Text>
                  </Pressable>
                </View>
                {activeLoans.slice(0, 3).map((loan) => (
                  <Pressable
                    key={loan.id}
                    onPress={() => router.push(`/(protected)/loans/${loan.id}`)}
                    style={styles.loanRow}
                  >
                    <View style={styles.loanRowLeft}>
                      <Text style={styles.loanCode}>{loan.loan_code ?? loan.id.slice(0, 8)}</Text>
                      <Text style={styles.mutedText}>
                        {loan.loan_type.toUpperCase()} · {loan.branch_name ?? "Branch"}
                      </Text>
                    </View>
                    <View style={styles.loanRowRight}>
                      <Text style={styles.loanBalance}>{formatINR(loan.remaining_balance)}</Text>
                      <Text style={styles.mutedText}>Principal left</Text>
                    </View>
                  </Pressable>
                ))}
              </Card>

              {/* Recent Payments */}
              <Card>
                <View style={styles.rowBetween}>
                  <Text style={styles.cardTitle}>{t.home.recentPayments}</Text>
                  <Pressable onPress={() => router.push("/(protected)/payments")}>
                    <Text style={styles.linkText}>All History</Text>
                  </Pressable>
                </View>
                {recentPaidPayments.length === 0 ? (
                  <Text style={styles.mutedText}>No payments recorded yet.</Text>
                ) : (
                  recentPaidPayments.map((p) => (
                    <View key={p.id} style={styles.paymentRow}>
                      <ReceiptText size={18} color={colors.green600} />
                      <View style={styles.loanRowLeft}>
                        <Text style={styles.loanCode}>{formatINR(p.amount)}</Text>
                        <Text style={styles.mutedText}>{formatTimestampIST(p.payment_date)}</Text>
                      </View>
                      <StatusBadge label="Paid" tone="success" />
                    </View>
                  ))
                )}
              </Card>
            </>
          )}

          {/* Quick Actions */}
          <View style={styles.quickRow}>
            <PrimaryButton
              label={t.home.applyCta}
              variant="primary"
              icon={<PlusCircle size={18} color={colors.white} />}
              onPress={() => router.push("/(tabs)/apply")}
              style={styles.flexBtn}
            />
            <PrimaryButton
              label={t.home.getHelpCta}
              variant="outline"
              icon={<HelpCircle size={18} color={colors.navy800} />}
              onPress={openSupport}
              style={styles.flexBtn}
            />
          </View>
          <Text style={styles.viewOnly}>{t.common.viewOnlyNotice}</Text>
        </>
      )}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  brandHeader: {
    backgroundColor: colors.navy900,
    borderRadius: radius.xl,
    padding: spacing.lg,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.md,
  },
  brandLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    flex: 1,
  },
  headerLogo: {
    width: 52,
    height: 38,
    backgroundColor: colors.white,
    borderRadius: radius.sm,
  },
  headerTextWrap: {
    flex: 1,
  },
  greeting: {
    color: colors.white,
    fontSize: 18,
    fontWeight: "800",
  },
  subline: {
    color: "#CBD5E1",
    fontSize: 12,
  },
  inboxBtn: {
    minWidth: 44,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
  },
  badgeDot: {
    position: "absolute",
    top: 4,
    right: 4,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: colors.green600,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 4,
  },
  badgeDotText: {
    color: colors.white,
    fontSize: 10,
    fontWeight: "800",
  },
  rowBetween: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: spacing.sm,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: "700",
    color: colors.textPrimary,
  },
  mutedText: {
    fontSize: 13,
    color: colors.textSecondary,
    lineHeight: 19,
  },
  amountBig: {
    fontSize: 22,
    fontWeight: "800",
    color: colors.navy800,
  },
  firstTimeCard: {
    backgroundColor: colors.navy50,
    borderColor: colors.navy100,
  },
  dueCard: {
    backgroundColor: colors.green50,
    borderColor: colors.green100,
  },
  dueAmount: {
    fontSize: 24,
    fontWeight: "800",
    color: colors.green700,
  },
  linkText: {
    color: colors.navy800,
    fontWeight: "700",
    fontSize: 13,
  },
  loanRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  loanRowLeft: {
    flex: 1,
    gap: 2,
  },
  loanRowRight: {
    alignItems: "flex-end",
  },
  loanCode: {
    fontSize: 14,
    fontWeight: "700",
    color: colors.textPrimary,
  },
  loanBalance: {
    fontSize: 15,
    fontWeight: "800",
    color: colors.navy800,
  },
  paymentRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    paddingVertical: spacing.xs,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  quickRow: {
    flexDirection: "row",
    gap: spacing.md,
  },
  flexBtn: {
    flex: 1,
  },
  viewOnly: {
    textAlign: "center",
    color: colors.textMuted,
    fontSize: 12,
    lineHeight: 18,
  },
});
