import React, { useMemo, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Clock, Landmark, ShieldAlert } from "lucide-react-native";
import { ScreenContainer } from "@/components/ui/ScreenContainer";
import { Card, PrimaryButton, SkeletonBox, StatusBadge } from "@/components/ui/Primitives";
import { CameraEvidenceCapture } from "@/components/evidence/CameraEvidenceCapture";
import { DocumentSlotUploader } from "@/components/evidence/DocumentSlotUploader";
import { useAuth } from "@/contexts/AuthContext";
import { useFocusRefresh } from "@/hooks/useFocusRefresh";
import { useI18n } from "@/i18n";
import {
  acceptRevisedTerms,
  fetchApplicationEvents,
  fetchApplicationEvidence,
  fetchCustomerApplications,
  fetchCustomerLoans,
  fetchSiteSettings,
  resubmitCorrectedApplication,
} from "@/lib/api";
import { buildLoanQuote, formatINR, formatTimestampIST, loanLabels, type LoanTypeKey } from "@/domain/loanCalculations";
import { appEnv } from "@/lib/env";
import { colors, spacing } from "@/theme/tokens";

export default function ApplicationDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user, session } = useAuth();
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [actionErr, setActionErr] = useState<string | null>(null);

  const appsQ = useQuery({
    queryKey: ["applications", user?.id],
    enabled: Boolean(user?.id),
    queryFn: fetchCustomerApplications,
  });

  const eventsQ = useQuery({
    queryKey: ["application-events", user?.id, id],
    enabled: Boolean(user?.id && id),
    queryFn: () => fetchApplicationEvents(id!),
  });

  const evidenceQ = useQuery({
    queryKey: ["application-evidence", user?.id, id],
    enabled: Boolean(user?.id && id),
    queryFn: () => fetchApplicationEvidence(id!),
  });

  const loansQ = useQuery({
    queryKey: ["loans", user?.id],
    enabled: Boolean(user?.id),
    queryFn: fetchCustomerLoans,
  });

  const settingsQ = useQuery({
    queryKey: ["site-settings"],
    queryFn: fetchSiteSettings,
  });

  const refresh = () => {
    void appsQ.refetch();
    void eventsQ.refetch();
    void evidenceQ.refetch();
    void loansQ.refetch();
  };

  const { refreshing, onRefresh } = useFocusRefresh(() =>
    Promise.all([appsQ.refetch(), eventsQ.refetch(), evidenceQ.refetch(), loansQ.refetch()])
  );

  const app = useMemo(() => (appsQ.data ?? []).find((a) => a.id === id) ?? null, [appsQ.data, id]);
  const linkedLoan = useMemo(() => (loansQ.data ?? []).find((l) => l.application_id === id) ?? null, [loansQ.data, id]);

  const correctionDocs = useMemo(
    () => (evidenceQ.data ?? []).filter((d) => d.review_state === "correction_requested"),
    [evidenceQ.data]
  );

  const revisedQuote = useMemo(() => {
    if (!app) return null;
    const fee =
      app.loan_type === "weekly"
        ? Number(settingsQ.data?.weekly_processing_fee_percent ?? 3)
        : Number(settingsQ.data?.processing_fee_percent ?? 2);
    return buildLoanQuote({
      loanType: app.loan_type as LoanTypeKey,
      principal: Number(app.amount),
      interestRate: Number(app.interest_rate),
      feePercent: fee,
      tenureWeeks: app.tenure_weeks ?? undefined,
      tenureDays: app.tenure_days ?? undefined,
      termMonths: app.term_months,
    });
  }, [app, settingsQ.data]);

  const handleAcceptRevisedTerms = async () => {
    if (!app || !revisedQuote) return;
    setBusy(true);
    setActionErr(null);
    try {
      await acceptRevisedTerms(app.id, revisedQuote as unknown as Record<string, unknown>, appEnv.termsVersion);
      refresh();
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : "Could not confirm revised terms.");
    } finally {
      setBusy(false);
    }
  };

  const handleResubmit = async () => {
    if (!app) return;
    setBusy(true);
    setActionErr(null);
    try {
      await resubmitCorrectedApplication(app.id);
      await queryClient.invalidateQueries({ queryKey: ["applications", user?.id] });
      refresh();
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : "Please replace all requested documents first.");
    } finally {
      setBusy(false);
    }
  };

  if (appsQ.isPending) {
    return (
      <ScreenContainer>
        <SkeletonBox height={140} />
        <SkeletonBox height={180} />
      </ScreenContainer>
    );
  }

  if (!app) {
    return (
      <ScreenContainer>
        <Card>
          <Text style={styles.title}>Application Not Found</Text>
          <Text style={styles.muted}>This application is unavailable or access has been revoked.</Text>
        </Card>
      </ScreenContainer>
    );
  }

  return (
    <ScreenContainer refreshing={refreshing} onRefresh={onRefresh}>
      <Card>
        <View style={styles.rowBetween}>
          <Text style={styles.code}>{app.application_code ?? app.id.slice(0, 8)}</Text>
          <StatusBadge
            label={app.status.replace("_", " ").toUpperCase()}
            tone={app.status === "approved" ? "success" : app.status === "rejected" ? "danger" : "info"}
          />
        </View>
        <Text style={styles.amount}>{formatINR(app.amount)}</Text>
        <Text style={styles.muted}>
          {loanLabels[app.loan_type as LoanTypeKey] ?? app.loan_type} · {app.interest_rate}% · {app.purpose}
        </Text>
        <Text style={styles.muted}>Submitted {formatTimestampIST(app.created_at)}</Text>
      </Card>

      {/* Approved Loan Link */}
      {app.status === "approved" ? (
        <Card style={styles.approvedCard}>
          <CheckCircle2 size={24} color={colors.green700} />
          {linkedLoan ? (
            <>
              <Text style={styles.title}>Loan Active: {linkedLoan.loan_code ?? ""}</Text>
              <PrimaryButton
                label={t.applications.viewLoan}
                variant="accent"
                icon={<Landmark size={18} color={colors.white} />}
                onPress={() => router.push(`/(protected)/loans/${linkedLoan.id}`)}
              />
            </>
          ) : (
            <>
              <Text style={styles.title}>{t.applications.preparingLoan}</Text>
              <PrimaryButton label={t.common.retry} variant="outline" onPress={refresh} />
            </>
          )}
        </Card>
      ) : null}

      {/* Revised Terms Confirmation */}
      {app.terms_revision_required && revisedQuote ? (
        <Card style={styles.warningCard}>
          <ShieldAlert size={22} color={colors.warning} />
          <Text style={styles.title}>{t.applications.termsUpdated}</Text>
          <Text style={styles.muted}>
            Updated Principal: {formatINR(revisedQuote.principal)} · Rate: {revisedQuote.interestRate}% · Instalment: {formatINR(revisedQuote.regularInstalment)}
          </Text>
          <PrimaryButton
            label={t.applications.acceptRevisedTerms}
            variant="accent"
            loading={busy}
            onPress={() => void handleAcceptRevisedTerms()}
          />
        </Card>
      ) : null}

      {/* Document Correction Flow */}
      {app.workflow_state === "correction_requested" ? (
        <>
          <Card style={styles.warningCard}>
            <ShieldAlert size={22} color={colors.warning} />
            <Text style={styles.title}>{t.applications.correctionNeeded}</Text>
            <Text style={styles.muted}>{app.correction_reason ?? "Please re-upload the flagged items below."}</Text>
          </Card>

          {session?.access_token &&
            correctionDocs.map((doc) =>
              doc.doc_type === "live_selfie" || doc.doc_type === "handwritten_signature" ? (
                <CameraEvidenceCapture
                  key={doc.id}
                  purpose={doc.doc_type}
                  accessToken={session.access_token}
                  applicationId={app.id}
                  currentDoc={doc}
                  onUploaded={refresh}
                />
              ) : (
                <DocumentSlotUploader
                  key={doc.id}
                  title={`${doc.doc_type.toUpperCase()} (${doc.doc_side})`}
                  subtitle={doc.customer_correction_reason ?? "Upload a clearer photo"}
                  docType={doc.doc_type}
                  docSide={doc.doc_side}
                  bankSubtype={doc.bank_proof_subtype ?? "passbook"}
                  accessToken={session.access_token}
                  applicationId={app.id}
                  currentDoc={doc}
                  onUploaded={refresh}
                />
              )
            )}

          {actionErr ? <Text style={styles.errorText}>{actionErr}</Text> : null}

          <PrimaryButton
            label={t.applications.resubmit}
            variant="accent"
            loading={busy}
            disabled={correctionDocs.length > 0}
            onPress={() => void handleResubmit()}
          />
        </>
      ) : null}

      {/* Chronological Timeline */}
      <Card>
        <Text style={styles.title}>{t.applications.timeline}</Text>
        {(eventsQ.data ?? []).length === 0 ? (
          <Text style={styles.muted}>Submitted {formatTimestampIST(app.created_at)}</Text>
        ) : (
          (eventsQ.data ?? []).map((ev) => (
            <View key={ev.id} style={styles.eventRow}>
              <Clock size={16} color={colors.navy800} />
              <View style={styles.eventBody}>
                <Text style={styles.eventTitle}>{ev.event_type.replace(/_/g, " ").toUpperCase()}</Text>
                {ev.customer_message ? <Text style={styles.muted}>{ev.customer_message}</Text> : null}
                <Text style={styles.eventTime}>{formatTimestampIST(ev.created_at)}</Text>
              </View>
            </View>
          ))
        )}
      </Card>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  rowBetween: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  code: {
    fontSize: 15,
    fontWeight: "700",
    color: colors.navy900,
  },
  amount: {
    fontSize: 24,
    fontWeight: "800",
    color: colors.navy800,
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
  approvedCard: {
    backgroundColor: colors.green50,
    borderColor: colors.green100,
  },
  warningCard: {
    backgroundColor: colors.warningBg,
    borderColor: "#FDE68A",
  },
  errorText: {
    color: colors.danger,
    fontSize: 13,
    fontWeight: "600",
  },
  eventRow: {
    flexDirection: "row",
    gap: spacing.sm,
    paddingVertical: spacing.xs,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  eventBody: {
    flex: 1,
    gap: 2,
  },
  eventTitle: {
    fontSize: 13,
    fontWeight: "700",
    color: colors.textPrimary,
  },
  eventTime: {
    fontSize: 11,
    color: colors.textMuted,
  },
});
