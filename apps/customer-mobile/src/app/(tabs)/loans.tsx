import React, { useCallback, useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight, Landmark } from "lucide-react-native";
import { ScreenContainer } from "@/components/ui/ScreenContainer";
import { Card, PrimaryButton, SkeletonBox, StatusBadge } from "@/components/ui/Primitives";
import { useAuth } from "@/contexts/AuthContext";
import { useI18n } from "@/i18n";
import { fetchCustomerLoans } from "@/lib/api";
import { formatINR, formatSqlDate, loanLabels, type LoanTypeKey } from "@/domain/loanCalculations";
import { colors, radius, spacing } from "@/theme/tokens";

export default function MyLoansTabScreen() {
  const router = useRouter();
  const { user } = useAuth();
  const { t } = useI18n();
  const [tab, setTab] = useState<"active" | "closed">("active");

  const loansQ = useQuery({
    queryKey: ["loans", user?.id],
    enabled: Boolean(user?.id),
    queryFn: fetchCustomerLoans,
  });

  useFocusEffect(
    useCallback(() => {
      void loansQ.refetch();
    }, [loansQ])
  );

  const filtered = useMemo(() => {
    const list = loansQ.data ?? [];
    return tab === "active"
      ? list.filter((l) => l.status === "active")
      : list.filter((l) => l.status !== "active");
  }, [loansQ.data, tab]);

  return (
    <ScreenContainer refreshing={loansQ.isRefetching} onRefresh={() => void loansQ.refetch()}>
      <View style={styles.segmentRow}>
        <Pressable
          onPress={() => setTab("active")}
          style={[styles.segmentBtn, tab === "active" && styles.segmentBtnActive]}
        >
          <Text style={[styles.segmentText, tab === "active" && styles.segmentTextActive]}>
            {t.loans.activeTab} ({(loansQ.data ?? []).filter((l) => l.status === "active").length})
          </Text>
        </Pressable>
        <Pressable
          onPress={() => setTab("closed")}
          style={[styles.segmentBtn, tab === "closed" && styles.segmentBtnActive]}
        >
          <Text style={[styles.segmentText, tab === "closed" && styles.segmentTextActive]}>
            {t.loans.closedTab} ({(loansQ.data ?? []).filter((l) => l.status !== "active").length})
          </Text>
        </Pressable>
      </View>

      {loansQ.isPending ? (
        <>
          <SkeletonBox height={110} />
          <SkeletonBox height={110} />
        </>
      ) : filtered.length === 0 ? (
        <Card style={styles.emptyCard}>
          <Landmark size={32} color={colors.textMuted} />
          <Text style={styles.titleText}>{t.loans.emptyTitle}</Text>
          <Text style={styles.mutedText}>{t.loans.emptyBody}</Text>
          <PrimaryButton
            label={t.home.requestLinkCta}
            variant="outline"
            onPress={() => router.push("/(protected)/link-member")}
          />
          <PrimaryButton
            label={t.home.applyCta}
            variant="accent"
            onPress={() => router.push("/(tabs)/apply")}
          />
        </Card>
      ) : (
        filtered.map((loan) => (
          <Pressable key={loan.id} onPress={() => router.push(`/(protected)/loans/${loan.id}`)}>
            <Card>
              <View style={styles.rowBetween}>
                <Text style={styles.codeText}>{loan.loan_code ?? loan.id.slice(0, 8)}</Text>
                <StatusBadge
                  label={loan.status.replace("_", " ").toUpperCase()}
                  tone={loan.status === "active" ? "success" : loan.status === "paid_off" ? "info" : "danger"}
                />
              </View>

              <Text style={styles.amountText}>{formatINR(loan.principal)}</Text>
              <Text style={styles.mutedText}>
                {loanLabels[loan.loan_type as LoanTypeKey] ?? loan.loan_type} · {loan.branch_name ?? "Branch"}
              </Text>

              <View style={styles.metricsRow}>
                <View>
                  <Text style={styles.metricLabel}>{t.loans.principalBalance}</Text>
                  <Text style={styles.metricVal}>{formatINR(loan.remaining_balance)}</Text>
                </View>
                <View>
                  <Text style={styles.metricLabel}>Started</Text>
                  <Text style={styles.metricVal}>{formatSqlDate(loan.approved_date ?? loan.start_date)}</Text>
                </View>
                <ChevronRight size={18} color={colors.textMuted} />
              </View>
            </Card>
          </Pressable>
        ))
      )}

      <Text style={styles.viewOnly}>{t.common.viewOnlyNotice}</Text>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  segmentRow: {
    flexDirection: "row",
    gap: spacing.sm,
  },
  segmentBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.white,
    alignItems: "center",
    justifyContent: "center",
  },
  segmentBtnActive: {
    backgroundColor: colors.navy800,
    borderColor: colors.navy800,
  },
  segmentText: {
    fontWeight: "700",
    fontSize: 14,
    color: colors.textPrimary,
  },
  segmentTextActive: {
    color: colors.white,
  },
  emptyCard: {
    alignItems: "center",
    padding: spacing.xxl,
  },
  rowBetween: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  codeText: {
    fontSize: 14,
    fontWeight: "700",
    color: colors.navy900,
  },
  titleText: {
    fontSize: 16,
    fontWeight: "700",
    color: colors.textPrimary,
  },
  amountText: {
    fontSize: 22,
    fontWeight: "800",
    color: colors.navy800,
  },
  mutedText: {
    fontSize: 13,
    color: colors.textSecondary,
    lineHeight: 19,
  },
  metricsRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingTop: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  metricLabel: {
    fontSize: 11,
    color: colors.textMuted,
  },
  metricVal: {
    fontSize: 14,
    fontWeight: "700",
    color: colors.textPrimary,
  },
  viewOnly: {
    textAlign: "center",
    color: colors.textMuted,
    fontSize: 12,
  },
});
