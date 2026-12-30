import React, { useState } from "react";
import { StyleSheet, Text } from "react-native";
import { useRouter } from "expo-router";
import { ScreenContainer } from "@/components/ui/ScreenContainer";
import { Card, InputField, PrimaryButton } from "@/components/ui/Primitives";
import { useAuth } from "@/contexts/AuthContext";
import { useI18n } from "@/i18n";
import { colors } from "@/theme/tokens";

export default function ForgotPasswordScreen() {
  const router = useRouter();
  const { sendPasswordReset } = useAuth();
  const { t } = useI18n();
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSend = async () => {
    if (!email.includes("@")) {
      setError("Enter a valid email address.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await sendPasswordReset(email);
      setSent(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send reset email.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScreenContainer>
      <Card>
        <Text style={styles.title}>{t.auth.resetPasswordTitle}</Text>
        <Text style={styles.hint}>{t.auth.resetPasswordHint}</Text>

        <InputField
          label={t.auth.email}
          value={email}
          onChangeText={setEmail}
          autoCapitalize="none"
          keyboardType="email-address"
          placeholder="you@example.com"
        />

        {error ? <Text style={styles.errorText}>{error}</Text> : null}
        {sent ? (
          <Text style={styles.sentText}>
            If an account exists for {email.trim()}, a secure password recovery link has been sent.
          </Text>
        ) : null}

        <PrimaryButton
          label={t.auth.sendResetLink}
          variant="primary"
          loading={busy}
          onPress={() => void handleSend()}
        />
        <PrimaryButton
          label={t.auth.signIn}
          variant="outline"
          onPress={() => router.replace("/(auth)/sign-in")}
        />
      </Card>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  title: {
    fontSize: 20,
    fontWeight: "800",
    color: colors.textPrimary,
  },
  hint: {
    fontSize: 14,
    color: colors.textSecondary,
    lineHeight: 20,
  },
  errorText: {
    color: colors.danger,
    fontSize: 13,
  },
  sentText: {
    color: colors.green700,
    fontSize: 13,
    fontWeight: "600",
  },
});
