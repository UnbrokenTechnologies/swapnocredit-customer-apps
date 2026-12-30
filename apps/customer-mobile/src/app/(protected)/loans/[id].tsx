import React, { useCallback, useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useFocusEffect, useLocalSearchParams } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import { FileText, Printer, Share2 } from "lucide-react-native";
import { ScreenContainer } from "@/components/ui/ScreenContainer";
import { Card, PrimaryButton, SkeletonBox, StatusBadge } from "@/components/ui/Primitives";
import { useAuth } from "@/contexts/AuthContext";
import { useI18n } from "@/i18n";
import { fetchCustomerLoanDetail, fetchSiteSettings } from "@/lib/api";
import {
  computeNonScheduledOutstanding,
  computeRowOutstanding,
  deriveEmiStatus,
  formatINR,
  formatSqlDate,
  formatTimestampIST,
  isScheduledLoan,
  loanLabels,
  todayISTDate,
  type EmiFilter,
  type LoanTypeKey,
} from "@/domain/loanCalculations";
import { createAgreementPdf, createReceiptPdf, createSchedulePdf } from "@/lib/pdfDocuments";
import { colors, radius, spacing } from "@/theme/tokens";

type SubTab = "schedule" | "payments" | "documents";

export default function LoanDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { user } = useAuth();
  const { t } = useI18n();
  const [subTab, setSubTab] = useState<SubTab>("schedule");
  const [emiFilter, setEmiFilter] = useState<EmiFilter>("all");
  const [pdfBusy, setPdfBusy] = useState<string | null>(null);
  const [pdfError, setPdfError] = useState<string | null>(null);

  const detailQ = useQuery({
    queryKey: ["loan-detail", user?.id, id],
    enabled: Boolean(user?.id && id),
    queryFn: () => fetchCustomerLoanDetail(id!),
  });

  const settingsQ = useQuery({
    queryKey: ["site-settings"],
    queryFn: fetchSiteSettings,
  });

  useFocusEffect(
    useCallback(() => {
      void detailQ.refetch();
    }, [detailQ])
  );

  const detail = detailQ.data;
  const loan = detail?.loan;
  const scheduled = isScheduledLoan(loan?.loan_type);
  const todayIst = todayISTDate();

  const paidPayments = useMemo(
    () => (detail?.payments ?? []).filter((p) => p.status !== "pending"),
    [detail?.payments]
  );

  const totalPaid = useMemo(
    () => paidPayments.reduce((s, p) => s + Number(p.amount || 0), 0),
    [paidPayments]
  );

  const totalOutstanding = useMemo(() => {
    if (!loan || !detail) return 0;
    if (loan.status === "paid_off") return 0;
    if (scheduled) {
      const totalRepayable =
        Number(loan.total_repayable ?? 0) > 0
          ? Number(loan.total_repayable)
          : detail.schedule.reduce((s, r) => s + Number(r.amount || 0), 0);
      return Math.max(0, Math.round((totalRepayable - totalPaid) * 100) / 100);
    }
    const settledInterestCount = paidPayments.filter(
      (p) => Number(p.interest_portion || 0) > 0 && Number(p.principal_portion || 0) === 0
    ).length;
    return computeNonScheduledOutstanding({
      status: loan.status,
      remainingBalance: Number(loan.remaining_balance),
      interestRate: Number(loan.interest_rate),
      startDate: loan.start_date,
      settledInterestCyclesCount: settledInterestCount,
    });
  }, [loan, detail, scheduled, totalPaid, paidPayments]);

  const filteredSchedule = useMemo(() => {
    const rows = detail?.schedule ?? [];
    if (emiFilter === "all") return rows;
    return rows.filter((r) => {
      const st = deriveEmiStatus(r, todayIst);
      if (emiFilter === "paid") return st === "paid";
      if (emiFilter === "overdue") return st === "overdue";
      if (emiFilter === "due") return st === "due";
      return st === "upcoming" || st === "partial";
    });
  }, [detail?.schedule, emiFilter, todayIst]);

  const nextDueRow = useMemo(
    () => (detail?.schedule ?? []).find((r) => r.status !== "paid") ?? null,
    [detail?.schedule]
  );

  const runPdfAction = async (key: string, fn: () => Promise<void>) => {
    setPdfBusy(key);
    setPdfError(null);
    try {
      await fn();
    } catch (err) {
      setPdfError(err instanceof Error ? err.message : "Could not generate PDF.");
    } finally {
      setPdfBusy(null);
    }
  };

  if (detailQ.isPending) {
    return (
      <ScreenContainer>
        <SkeletonBox height={180} />
        <SkeletonBox height={220} />
      </ScreenContainer>
    );
  }

  if (!detail || !loan) {
    return (
      <ScreenContainer>
        <Card>
          <Text style={styles.title}>Loan Unavailable</Text>
          <Text style={styles.muted}>This loan could not be found or your access link was updated.</Text>
        </Card>
      </ScreenContainer>
    );
  }

  const feeAmount = loan.fee_amount !== null && loan.fee_amount !== undefined ? Number(loan.fee_amount) : null;
  const netDisbursed =
    feeAmount !== null ? Math.max(0, Math.round((Number(loan.principal) - feeAmount) * 100) / 100) : null;
  const regularInstalment =
    loan.loan_type === "weekly"
      ? loan.weekly_emi
      : loan.loan_type === "daily"
        ? loan.daily_emi
        : null;

  return (
    <ScreenContainer refreshing={detailQ.isRefetching} onRefresh={() => void detailQ.refetch()}>
      {/* Summary Header Card */}
      <Card>
        <View style={styles.rowBetween}>
          <Text style={styles.code}>{loan.loan_code ?? loan.id.slice(0, 8)}</Text>
          <StatusBadge
            label={loan.status.replace("_", " ").toUpperCase()}
            tone={loan.status === "active" ? "success" : loan.status === "paid_off" ? "info" : "danger"}
          />
        </View>
        <Text style={styles.amount}>{formatINR(loan.principal)}</Text>
        <Text style={styles.muted}>
          {loanLabels[loan.loan_type as LoanTypeKey] ?? loan.loan_type} · {loan.branch_name ?? "Branch"}
        </Text>

        <View style={styles.metricsGrid}>
          <Metric label={t.loans.principalBalance} value={formatINR(loan.remaining_balance)} />
          <Metric label={t.loans.totalOutstanding} value={formatINR(totalOutstanding)} />
          <Metric label={t.loans.totalPaid} value={formatINR(totalPaid)} />
          <Metric
            label={t.loans.processingFee}
            value={
              feeAmount !== null
                ? `${formatINR(feeAmount)} (${loan.fee_percent ?? 0}%)`
                : "Not recorded"
            }
          />
          {netDisbursed !== null ? (
            <Metric label={t.loans.netDisbursed} value={formatINR(netDisbursed)} />
          ) : null}
          <Metric
            label="Interest & Term"
            value={
              loan.loan_type === "weekly"
                ? `${loan.interest_rate}% / mo · ${loan.tenure_weeks} wks`
                : loan.loan_type === "daily"
                  ? `${loan.interest_rate}% flat · ${loan.tenure_days} days`
                  : `${loan.interest_rate}% / yr · ${loan.term_months} mo`
            }
          />
          {regularInstalment ? (
            <Metric label="Regular EMI" value={formatINR(regularInstalment)} />
          ) : null}
          {loan.total_repayable ? (
            <Metric label="Total Repayable" value={formatINR(loan.total_repayable)} />
          ) : null}
          <Metric
            label="Start / Approval Date"
            value={formatSqlDate(loan.approved_date ?? loan.start_date)}
          />
          <Metric
            label="Next Due"
            value={
              loan.status === "paid_off"
                ? "Paid off"
                : nextDueRow
                  ? `${formatINR(computeRowOutstanding(nextDueRow))} on ${formatSqlDate(nextDueRow.due_date)}`
                  : "Per monthly billing"
            }
          />
        </View>
      </Card>

      {/* View-Only Notice */}
      <Text style={styles.viewOnly}>{t.common.viewOnlyNotice}</Text>

      {/* Sub-navigation tabs */}
      <View style={styles.tabRow}>
        {(["schedule", "payments", "documents"] as SubTab[]).map((tabKey) => (
          <Pressable
            key={tabKey}
            onPress={() => setSubTab(tabKey)}
            style={[styles.tabBtn, subTab === tabKey && styles.tabBtnActive]}
          >
            <Text style={[styles.tabText, subTab === tabKey && styles.tabTextActive]}>
              {tabKey === "schedule"
                ? t.loans.scheduleTab
                : tabKey === "payments"
                  ? t.loans.paymentsTab
                  : t.loans.documentsTab}
            </Text>
          </Pressable>
        ))}
      </View>

      {/* SCHEDULE TAB */}
      {subTab === "schedule" ? (
        scheduled ? (
          <>
            <View style={styles.filterRow}>
              {(["all", "upcoming", "due", "overdue", "paid"] as EmiFilter[]).map((f) => (
                <Pressable
                  key={f}
                  onPress={() => setEmiFilter(f)}
                  style={[styles.filterPill, emiFilter === f && styles.filterPillActive]}
                >
                  <Text style={[styles.filterText, emiFilter === f && styles.filterTextActive]}>
                    {t.loans.filters[f]}
                  </Text>
                </Pressable>
              ))}
            </View>

            {filteredSchedule.length === 0 ? (
              <Card>
                <Text style={styles.muted}>No instalments match this filter.</Text>
              </Card>
            ) : (
              filteredSchedule.map((row) => {
                const st = deriveEmiStatus(row, todayIst);
                const rowOut = computeRowOutstanding(row);
                const tone =
                  st === "paid"
                    ? "success"
                    : st === "overdue"
                      ? "danger"
                      : st === "due" || st === "partial"
                        ? "warning"
                        : "info";
                return (
                  <Card key={row.id} style={styles.rowCard}>
                    <View style={styles.rowBetween}>
                      <Text style={styles.rowTitle}>
                        #{row.installment_no} · {formatSqlDate(row.due_date)}
                      </Text>
                      <StatusBadge label={st.toUpperCase()} tone={tone} />
                    </View>
                    <View style={styles.rowBetween}>
                      <Text style={styles.muted}>
                        EMI: {formatINR(row.amount)} · Paid: {formatINR(row.paid_amount)}
                      </Text>
                      <Text style={styles.rowOut}>
                        {st === "paid" ? "Settled" : `Due: ${formatINR(rowOut)}`}
                      </Text>
                    </View>
                    {row.paid_date ? (
                      <Text style={styles.smallMeta}>Paid on {formatTimestampIST(row.paid_date)}</Text>
                    ) : null}
                  </Card>
                );
              })
            )}
          </>
        ) : (
          <Card>
            <Text style={styles.title}>
              {loan.loan_type === "interest_only" ? "Interest-Only Ledger Model" : "Standard Monthly Loan"}
            </Text>
            <Text style={styles.muted}>
              {loan.loan_type === "interest_only"
                ? `Monthly interest accrues on remaining principal (${formatINR(loan.remaining_balance)}) at ${loan.interest_rate}%/yr. Principal repayments and interest dues are tracked separately in Payment History.`
                : `This loan does not use a pre-generated fixed daily/weekly EMI table. Track recorded principal/interest payments in Payment History.`}
            </Text>
          </Card>
        )
      ) : null}

      {/* PAYMENTS TAB */}
      {subTab === "payments" ? (
        detail.payments.length === 0 ? (
          <Card>
            <Text style={styles.muted}>No payments recorded for this loan yet.</Text>
          </Card>
        ) : (
          detail.payments.map((p) => {
            const isPending = p.status === "pending";
            return (
              <Card key={p.id} style={isPending ? styles.pendingCard : undefined}>
                <View style={styles.rowBetween}>
                  <Text style={styles.amountSmall}>{formatINR(p.amount)}</Text>
                  <StatusBadge
                    label={isPending ? "PENDING INTEREST" : "PAID"}
                    tone={isPending ? "warning" : "success"}
                  />
                </View>
                <Text style={styles.muted}>
                  {isPending ? "Billing Date: " : "Payment Date: "}
                  {formatTimestampIST(p.payment_date)}
                </Text>
                <Text style={styles.muted}>
                  Principal: {formatINR(p.principal_portion)} · Interest: {formatINR(p.interest_portion)}
                  {!isPending ? ` · Method: ${p.payment_method === "auto" ? "Auto" : "Normal"}` : ""}
                </Text>
                {isPending ? (
                  <Text style={styles.pendingWarn}>{t.loans.pendingInterestNote}</Text>
                ) : (
                  <View style={styles.docActions}>
                    <PrimaryButton
                      label={t.loans.downloadReceipt}
                      variant="outline"
                      loading={pdfBusy === `rcpt-share-${p.id}`}
                      icon={<Share2 size={15} color={colors.navy800} />}
                      onPress={() =>
                        void runPdfAction(`rcpt-share-${p.id}`, () =>
                          createReceiptPdf(detail, p, settingsQ.data!, "share")
                        )
                      }
                      style={styles.smallBtn}
                    />
                    <PrimaryButton
                      label="Print"
                      variant="outline"
                      loading={pdfBusy === `rcpt-print-${p.id}`}
                      icon={<Printer size={15} color={colors.navy800} />}
                      onPress={() =>
                        void runPdfAction(`rcpt-print-${p.id}`, () =>
                          createReceiptPdf(detail, p, settingsQ.data!, "print")
                        )
                      }
                      style={styles.smallBtn}
                    />
                  </View>
                )}
              </Card>
            );
          })
        )
      ) : null}

      {/* DOCUMENTS TAB */}
      {subTab === "documents" ? (
        <Card>
          <Text style={styles.title}>Verified Loan Documents</Text>
          {pdfError ? <Text style={styles.errorText}>{pdfError}</Text> : null}
          <View style={styles.docActions}>
            <PrimaryButton
              label={t.loans.downloadAgreement}
              variant="primary"
              loading={pdfBusy === "agree-share"}
              icon={<FileText size={16} color={colors.white} />}
              onPress={() =>
                void runPdfAction("agree-share", () =>
                  createAgreementPdf(detail, settingsQ.data!, "share")
                )
              }
              style={styles.flexBtn}
            />
            <PrimaryButton
              label="Print"
              variant="outline"
              loading={pdfBusy === "agree-print"}
              icon={<Printer size={16} color={colors.navy800} />}
              onPress={() =>
                void runPdfAction("agree-print", () =>
                  createAgreementPdf(detail, settingsQ.data!, "print")
                )
              }
            />
          </View>

          {scheduled && detail.schedule.length > 0 ? (
            <View style={styles.docActions}>
              <PrimaryButton
                label={t.loans.downloadSchedule}
                variant="accent"
                loading={pdfBusy === "sched-share"}
                icon={<FileText size={16} color={colors.white} />}
                onPress={() =>
                  void runPdfAction("sched-share", () =>
                    createSchedulePdf(detail, settingsQ.data!, "share")
                  )
                }
                style={styles.flexBtn}
              />
              <PrimaryButton
                label="Print"
                variant="outline"
                loading={pdfBusy === "sched-print"}
                icon={<Printer size={16} color={colors.navy800} />}
                onPress={() =>
                  void runPdfAction("sched-print", () =>
                    createSchedulePdf(detail, settingsQ.data!, "print")
                  )
                }
              />
            </View>
          ) : null}
        </Card>
      ) : null}
    </ScreenContainer>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.metricCell}>
      <Text style={styles.metricLabel}>{label}</Text>
      <Text style={styles.metricValue}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  rowBetween: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: spacing.sm,
  },
  code: {
    fontSize: 15,
    fontWeight: "700",
    color: colors.navy900,
  },
  amount: {
    fontSize: 26,
    fontWeight: "800",
    color: colors.navy800,
  },
  amountSmall: {
    fontSize: 18,
    fontWeight: "800",
    color: colors.textPrimary,
  },
  title: {
    fontSize: 16,
    fontWeight: "700",
    color: colors.textPrimary,
  },
  muted: {
    fontSize: 13,
    color: colors.textSecondary,
    lineHeight: 19,
  },
  metricsGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.md,
    marginTop: spacing.sm,
    paddingTop: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  metricCell: {
    width: "46%",
    gap: 2,
  },
  metricLabel: {
    fontSize: 11,
    color: colors.textMuted,
  },
  metricValue: {
    fontSize: 14,
    fontWeight: "700",
    color: colors.textPrimary,
  },
  viewOnly: {
    textAlign: "center",
    color: colors.textMuted,
    fontSize: 12,
  },
  tabRow: {
    flexDirection: "row",
    gap: spacing.xs,
  },
  tabBtn: {
    flex: 1,
    minHeight: 42,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.white,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 6,
  },
  tabBtnActive: {
    backgroundColor: colors.navy800,
    borderColor: colors.navy800,
  },
  tabText: {
    fontSize: 12,
    fontWeight: "700",
    color: colors.textPrimary,
    textAlign: "center",
  },
  tabTextActive: {
    color: colors.white,
  },
  filterRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.xs,
  },
  filterPill: {
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.white,
  },
  filterPillActive: {
    backgroundColor: colors.green600,
    borderColor: colors.green600,
  },
  filterText: {
    fontSize: 12,
    fontWeight: "700",
    color: colors.textPrimary,
  },
  filterTextActive: {
    color: colors.white,
  },
  rowCard: {
    padding: spacing.md,
  },
  rowTitle: {
    fontSize: 14,
    fontWeight: "700",
    color: colors.textPrimary,
  },
  rowOut: {
    fontSize: 13,
    fontWeight: "700",
    color: colors.navy800,
  },
  smallMeta: {
    fontSize: 11,
    color: colors.green700,
    fontWeight: "600",
  },
  pendingCard: {
    backgroundColor: colors.warningBg,
    borderColor: "#FDE68A",
  },
  pendingWarn: {
    fontSize: 12,
    fontWeight: "700",
    color: colors.warning,
  },
  docActions: {
    flexDirection: "row",
    gap: spacing.sm,
    marginTop: spacing.xs,
  },
  smallBtn: {
    minHeight: 40,
    paddingHorizontal: spacing.md,
    flex: 1,
  },
  flexBtn: {
    flex: 1,
  },
  errorText: {
    color: colors.danger,
    fontSize: 13,
  },
});
