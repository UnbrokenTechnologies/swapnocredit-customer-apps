import React, { useCallback } from "react";
import { Alert, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronRight, FileText } from "lucide-react-native";
import { ScreenContainer } from "@/components/ui/ScreenContainer";
import { Card, PrimaryButton, SkeletonBox, StatusBadge } from "@/components/ui/Primitives";
import { useAuth } from "@/contexts/AuthContext";
import { useI18n } from "@/i18n";
import {
  discardActiveDraft,
  fetchCustomerApplications,
  fetchOrCreateActiveDraft,
} from "@/lib/api";
import { formatINR, formatTimestampIST, loanLabels, type LoanTypeKey } from "@/domain/loanCalculations";
import { colors, spacing } from "@/theme/tokens";

export default function ApplicationsTabScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const { t } = useI18n();

  const appsQ = useQuery({
    queryKey: ["applications", user?.id],
    enabled: Boolean(user?.id),
    queryFn: fetchCustomerApplications,
  });

  const draftQ = useQuery({
    queryKey: ["active-draft", user?.id],
    enabled: Boolean(user?.id),
    queryFn: () => fetchOrCreateActiveDraft(user!.id),
  });

  const refresh = useCallback(() => {
    void appsQ.refetch();
    void draftQ.refetch();
  }, [appsQ, draftQ]);

  useFocusEffect(
    useCallback(() => {
      refresh();
    }, [refresh])
  );

  const hasMeaningfulDraft = Boolean(
    draftQ.data &&
      (draftQ.data.amount || draftQ.data.loan_type || draftQ.data.current_step !== "product")
  );

  const handleDiscardDraft = () => {
    if (!draftQ.data) return;
    const performDiscard = () => {
      void discardActiveDraft(draftQ.data!.id).then(() =>
        queryClient.invalidateQueries({ queryKey: ["active-draft", user?.id] })
      );
    };
    if (Platform.OS === "web" && typeof window !== "undefined") {
      if (window.confirm("Discard Saved Draft? Any unsaved draft fields and draft uploads will be cleared.")) {
        performDiscard();
      }
      return;
    }
    Alert.alert("Discard Saved Draft?", "Any unsaved draft fields and draft uploads will be cleared.", [
      { text: t.common.cancel, style: "cancel" },
      {
        text: t.applications.discardDraft,
        style: "destructive",
        onPress: performDiscard,
      },
    ]);
  };

  return (
    <ScreenContainer refreshing={appsQ.isRefetching} onRefresh={refresh}>
      {hasMeaningfulDraft && draftQ.data ? (
        <Card style={styles.draftCard}>
          <View style={styles.rowBetween}>
            <StatusBadge label={t.applications.draftBadge} tone="info" />
            <Text style={styles.mutedText}>Step: {draftQ.data.current_step}</Text>
          </View>
          <Text style={styles.titleText}>
            {draftQ.data.loan_type
              ? loanLabels[draftQ.data.loan_type as LoanTypeKey] ?? draftQ.data.loan_type
              : "In-progress Loan Application"}
            {draftQ.data.amount ? ` · ${formatINR(draftQ.data.amount)}` : ""}
          </Text>
          <Text style={styles.mutedText}>Last saved {formatTimestampIST(draftQ.data.updated_at)}</Text>
          <View style={styles.btnRow}>
            <PrimaryButton
              label={t.applications.resumeDraft}
              variant="primary"
              onPress={() => router.push("/(tabs)/apply")}
              style={styles.flexBtn}
            />
            <PrimaryButton
              label={t.applications.discardDraft}
              variant="outline"
              onPress={handleDiscardDraft}
              style={styles.flexBtn}
            />
          </View>
        </Card>
      ) : null}

      {appsQ.isPending ? (
        <>
          <SkeletonBox height={100} />
          <SkeletonBox height={100} />
        </>
      ) : (appsQ.data ?? []).length === 0 ? (
        <Card style={styles.emptyCard}>
          <FileText size={32} color={colors.textMuted} />
          <Text style={styles.titleText}>{t.applications.emptyTitle}</Text>
          <Text style={styles.mutedText}>{t.applications.emptyBody}</Text>
          <PrimaryButton
            label={t.home.applyCta}
            variant="accent"
            onPress={() => router.push("/(tabs)/apply")}
          />
        </Card>
      ) : (
        (appsQ.data ?? []).map((app) => {
          const needsCorrection = app.workflow_state === "correction_requested";
          const needsTerms = app.terms_revision_required;
          const tone =
            app.status === "approved"
              ? "success"
              : app.status === "rejected"
                ? "danger"
                : needsCorrection || needsTerms
                  ? "warning"
                  : "info";

          return (
            <Pressable
              key={app.id}
              onPress={() => router.push(`/(protected)/applications/${app.id}`)}
            >
              <Card>
                <View style={styles.rowBetween}>
                  <Text style={styles.codeText}>{app.application_code ?? app.id.slice(0, 8)}</Text>
                  <StatusBadge label={app.status.replace("_", " ").toUpperCase()} tone={tone} />
                </View>

                <Text style={styles.amountText}>{formatINR(app.amount)}</Text>
                <Text style={styles.mutedText}>
                  {loanLabels[app.loan_type as LoanTypeKey] ?? app.loan_type} · {app.interest_rate}%
                </Text>

                {needsCorrection ? (
                  <StatusBadge label={t.applications.correctionNeeded} tone="warning" />
                ) : null}
                {needsTerms ? (
                  <StatusBadge label={t.applications.termsUpdated} tone="warning" />
                ) : null}

                <View style={styles.rowBetween}>
                  <Text style={styles.mutedText}>Updated {formatTimestampIST(app.updated_at)}</Text>
                  <ChevronRight size={18} color={colors.textMuted} />
                </View>
              </Card>
            </Pressable>
          );
        })
      )}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  draftCard: {
    backgroundColor: colors.navy50,
    borderColor: colors.navy100,
  },
  emptyCard: {
    alignItems: "center",
    padding: spacing.xxl,
  },
  rowBetween: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: spacing.sm,
  },
  titleText: {
    fontSize: 16,
    fontWeight: "700",
    color: colors.textPrimary,
  },
  codeText: {
    fontSize: 14,
    fontWeight: "700",
    color: colors.navy900,
  },
  amountText: {
    fontSize: 20,
    fontWeight: "800",
    color: colors.navy800,
  },
  mutedText: {
    fontSize: 13,
    color: colors.textSecondary,
  },
  btnRow: {
    flexDirection: "row",
    gap: spacing.sm,
    marginTop: spacing.xs,
  },
  flexBtn: {
    flex: 1,
  },
});
