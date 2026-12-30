import React, { useState } from "react";
import { Alert, Platform, StyleSheet, Text } from "react-native";
import { ScreenContainer } from "@/components/ui/ScreenContainer";
import { Card, InputField, PrimaryButton } from "@/components/ui/Primitives";
import { requestAccountDeletion } from "@/lib/api";
import { appEnv } from "@/lib/env";
import { colors } from "@/theme/tokens";

export default function LegalAndDeletionScreen() {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const submitDeletionRequest = () => {
    setBusy(true);
    setErrorMsg(null);
    void requestAccountDeletion(reason)
      .then(() => {
        setStatusMsg(
          "Your deletion request has been logged. Support will review active loan and statutory retention requirements before completing."
        );
      })
      .catch((err) => {
        setErrorMsg(err instanceof Error ? err.message : "Could not submit deletion request.");
      })
      .finally(() => setBusy(false));
  };

  const handleRequestDeletion = () => {
    const promptMessage =
      "If you have an active loan, statutory loan records must be retained until closure and regulatory retention periods expire. Submit deletion request?";
    if (Platform.OS === "web" && typeof window !== "undefined") {
      if (window.confirm(promptMessage)) {
        submitDeletionRequest();
      }
      return;
    }

    Alert.alert("Request Account Deletion", promptMessage, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Submit Request",
        style: "destructive",
        onPress: submitDeletionRequest,
      },
    ]);
  };

  return (
    <ScreenContainer>
      <Card>
        <Text style={styles.title}>Privacy Notice & Evidence Retention ({appEnv.privacyVersion})</Text>
        <Text style={styles.body}>
          Swapno Credit collects your contact, identity, bank proof, live selfie, and handwritten signature solely for borrower verification, loan underwriting, and regulatory compliance. Submitted KYC evidence is stored privately and retained for statutory audit periods. Abandoned draft files are automatically purged after 30 days.
        </Text>
        <Text style={styles.body}>
          Live camera photos are reviewed by authorised human staff; the app does not perform automated biometric liveness certification or digital e-sign certification.
        </Text>
      </Card>

      <Card>
        <Text style={styles.title}>Terms of Service ({appEnv.termsVersion})</Text>
        <Text style={styles.body}>
          All loan approvals, disbursements, interest calculations, and EMI collections are executed exclusively by authorised Swapno Credit staff. This mobile app provides application submission, status tracking, and view-only loan/payment records.
        </Text>
        <Text style={styles.muted}>Support Email: {appEnv.supportEmail}</Text>
      </Card>

      <Card>
        <Text style={styles.title}>Account Deletion Request</Text>
        <InputField
          label="Reason (Optional)"
          value={reason}
          onChangeText={setReason}
          placeholder="Optional note for support"
        />
        {statusMsg ? <Text style={styles.success}>{statusMsg}</Text> : null}
        {errorMsg ? <Text style={styles.error}>{errorMsg}</Text> : null}
        <PrimaryButton
          label="Request Account Deletion"
          variant="danger"
          loading={busy}
          onPress={handleRequestDeletion}
        />
      </Card>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  title: {
    fontSize: 16,
    fontWeight: "800",
    color: colors.textPrimary,
  },
  body: {
    fontSize: 13,
    color: colors.textSecondary,
    lineHeight: 20,
  },
  muted: {
    fontSize: 13,
    color: colors.navy800,
    fontWeight: "600",
  },
  success: {
    color: colors.green700,
    fontSize: 13,
    fontWeight: "600",
  },
  error: {
    color: colors.danger,
    fontSize: 13,
    fontWeight: "600",
  },
});
