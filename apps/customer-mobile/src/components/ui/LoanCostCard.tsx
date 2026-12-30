import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { Card, StatusBadge } from "./Primitives";
import { formatINR, formatSqlDate, type LoanCostQuote } from "@/domain/loanCalculations";
import { colors, spacing } from "@/theme/tokens";
import { useI18n } from "@/i18n";

export function LoanCostCard({ quote }: { quote: LoanCostQuote }) {
  const { t } = useI18n();
  return (
    <Card style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.title}>{t.apply.costSummary}</Text>
        <StatusBadge label={t.apply.estimateBadge} tone="info" />
      </View>

      <Row label={t.apply.principal} value={formatINR(quote.principal)} />
      <Row label="Interest Basis" value={`${quote.interestRate}% · ${quote.interestBasisLabel}`} />
      <Row label="Duration" value={quote.durationLabel} />
      <Row
        label={`${t.apply.processingFee} (${quote.processingFeePercent}%)`}
        value={formatINR(quote.processingFeeAmount)}
      />
      <Row label={t.apply.netProceeds} value={formatINR(quote.netProceeds)} highlight />
      <Row
        label={
          quote.loanType === "interest_only"
            ? "Estimated Monthly Interest"
            : t.apply.regularEmi
        }
        value={formatINR(quote.regularInstalment)}
      />
      {quote.finalInstalment !== null ? (
        <Row label={t.apply.finalEmi} value={formatINR(quote.finalInstalment)} />
      ) : null}
      {quote.totalInterest !== null ? (
        <Row label="Total Interest" value={formatINR(quote.totalInterest)} />
      ) : null}
      {quote.totalPayable !== null ? (
        <Row label={t.apply.totalPayable} value={formatINR(quote.totalPayable)} highlight />
      ) : (
        <Text style={styles.note}>
          Interest-only loan: monthly interest is billed separately; principal ({formatINR(quote.principal)}) is repaid separately or at maturity.
        </Text>
      )}
      {quote.estimatedFirstDueDate ? (
        <Row
          label="Sample First Due Date"
          value={`${formatSqlDate(quote.estimatedFirstDueDate)} (if disbursed today)`}
        />
      ) : null}
    </Card>
  );
}

function Row({ label, value, highlight }: { label: string; value: string; highlight?: boolean }) {
  return (
    <View style={styles.row}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={[styles.rowValue, highlight && styles.rowHighlight]}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: colors.navy50,
    borderColor: colors.navy100,
  },
  header: {
    gap: spacing.xs,
    marginBottom: spacing.xs,
  },
  title: {
    fontSize: 16,
    fontWeight: "700",
    color: colors.navy900,
  },
  row: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    gap: spacing.md,
    paddingVertical: 4,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  rowLabel: {
    flex: 1,
    color: colors.textSecondary,
    fontSize: 13,
  },
  rowValue: {
    color: colors.textPrimary,
    fontSize: 14,
    fontWeight: "600",
    textAlign: "right",
  },
  rowHighlight: {
    color: colors.green700,
    fontWeight: "800",
  },
  note: {
    fontSize: 12,
    color: colors.textSecondary,
    marginTop: spacing.xs,
  },
});
