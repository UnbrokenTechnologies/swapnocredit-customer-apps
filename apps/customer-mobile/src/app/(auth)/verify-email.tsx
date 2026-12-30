import React, { useEffect, useState } from "react";
import { StyleSheet, Text } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { MailCheck } from "lucide-react-native";
import { ScreenContainer } from "@/components/ui/ScreenContainer";
import { Card, InputField, PrimaryButton } from "@/components/ui/Primitives";
import { useAuth } from "@/contexts/AuthContext";
import { useI18n } from "@/i18n";
import { colors, spacing } from "@/theme/tokens";

export default function VerifyEmailScreen() {
  const params = useLocalSearchParams<{ email?: string }>();
  const router = useRouter();
  const { user, resendVerificationEmail, refreshSession, signOut } = useAuth();
  const { t, interpolate } = useI18n();

  const [email, setEmail] = useState(params.email ?? user?.email ?? "");
  const [cooldown, setCooldown] = useState(0);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  const handleResend = async () => {
    if (!email.trim() || cooldown > 0) return;
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await resendVerificationEmail(email);
      setCooldown(60);
      setStatusMsg("Verification link sent. Check your inbox and spam folder.");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not resend verification email.");
    } finally {
      setBusy(false);
    }
  };

  const handleCheck = async () => {
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const updated = await refreshSession();
      if (updated?.email_confirmed_at || updated?.confirmed_at) {
        router.replace("/(tabs)/home");
      } else {
        setStatusMsg("Email is not verified yet. Open the verification link or sign in after verifying.");
      }
    } catch {
      setStatusMsg("If you verified on another device, please sign in with your email and password.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScreenContainer>
      <Card>
        <MailCheck size={36} color={colors.green600} />
        <Text style={styles.title}>{t.auth.verifyEmailTitle}</Text>
        <Text style={styles.body}>{t.auth.verifyEmailBody}</Text>

        <InputField
          label={t.auth.email}
          value={email}
          onChangeText={setEmail}
          autoCapitalize="none"
          keyboardType="email-address"
        />

        {statusMsg ? <Text style={styles.successText}>{statusMsg}</Text> : null}
        {errorMsg ? <Text style={styles.errorText}>{errorMsg}</Text> : null}

        <PrimaryButton
          label={t.auth.checkVerified}
          variant="accent"
          loading={busy}
          onPress={() => void handleCheck()}
        />

        <PrimaryButton
          label={
            cooldown > 0
              ? interpolate(t.auth.resendCooldown, { seconds: cooldown })
              : t.auth.resendEmail
          }
          variant="outline"
          disabled={cooldown > 0 || busy || !email.trim()}
          onPress={() => void handleResend()}
        />

        <PrimaryButton
          label={t.auth.signIn}
          variant="ghost"
          onPress={() => {
            void signOut().then(() => router.replace("/(auth)/sign-in"));
          }}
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
    marginTop: spacing.xs,
  },
  body: {
    fontSize: 14,
    color: colors.textSecondary,
    lineHeight: 20,
  },
  successText: {
    color: colors.green700,
    fontSize: 13,
    fontWeight: "600",
  },
  errorText: {
    color: colors.danger,
    fontSize: 13,
    fontWeight: "600",
  },
});
