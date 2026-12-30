import React, { useState } from "react";
import { StyleSheet, Text } from "react-native";
import { useRouter } from "expo-router";
import { useQueryClient } from "@tanstack/react-query";
import { ScreenContainer } from "@/components/ui/ScreenContainer";
import { Card, InputField, PrimaryButton } from "@/components/ui/Primitives";
import { useAuth } from "@/contexts/AuthContext";
import { requestMemberLink } from "@/lib/api";
import { colors } from "@/theme/tokens";

export default function LinkMemberScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const [memberCode, setMemberCode] = useState("");
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);

  const handleSubmit = async () => {
    if (!memberCode.trim() && !phone.trim()) {
      setError("Enter your branch Member Code or registered phone number.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await requestMemberLink({
        memberCode: memberCode.trim() || undefined,
        phone: phone.trim() || undefined,
      });
      await queryClient.invalidateQueries({ queryKey: ["member-profile", user?.id] });
      setSubmitted(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not submit linkage request.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScreenContainer>
      <Card>
        <Text style={styles.title}>Link Existing Branch Member</Text>
        <Text style={styles.muted}>
          For your privacy and security, Swapno Credit never auto-links accounts by typed details. Staff will verify your request before revealing existing branch loans.
        </Text>

        {submitted ? (
          <>
            <Text style={styles.success}>
              Request submitted. Staff will verify your identity and update your profile status.
            </Text>
            <PrimaryButton label="Back to Profile" variant="primary" onPress={() => router.back()} />
          </>
        ) : (
          <>
            <InputField
              label="Member Code (Optional)"
              value={memberCode}
              onChangeText={(v) => setMemberCode(v.toUpperCase())}
              placeholder="e.g. M2612001"
              autoCapitalize="characters"
            />
            <InputField
              label="Registered Mobile Number"
              value={phone}
              onChangeText={setPhone}
              keyboardType="number-pad"
              maxLength={10}
              placeholder="9876543210"
            />
            {error ? <Text style={styles.error}>{error}</Text> : null}
            <PrimaryButton
              label="Submit Verification Request"
              variant="accent"
              loading={busy}
              onPress={() => void handleSubmit()}
            />
          </>
        )}
      </Card>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  title: {
    fontSize: 18,
    fontWeight: "800",
    color: colors.textPrimary,
  },
  muted: {
    fontSize: 13,
    color: colors.textSecondary,
    lineHeight: 19,
  },
  success: {
    color: colors.green700,
    fontSize: 14,
    fontWeight: "700",
  },
  error: {
    color: colors.danger,
    fontSize: 13,
    fontWeight: "600",
  },
});
