import React, { useState } from "react";
import { StyleSheet, Text } from "react-native";
import { useRouter } from "expo-router";
import { ScreenContainer } from "@/components/ui/ScreenContainer";
import { Card, InputField, PrimaryButton } from "@/components/ui/Primitives";
import { useAuth } from "@/contexts/AuthContext";
import { useI18n } from "@/i18n";
import { colors } from "@/theme/tokens";

export default function ResetPasswordScreen() {
  const router = useRouter();
  const { updatePassword, clearPasswordRecovery } = useAuth();
  const { t } = useI18n();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleUpdate = async () => {
    if (password.length < 8) {
      setError("Password must be at least 8 characters.");
      return;
    }
    if (password !== confirm) {
      setError("Passwords do not match.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await updatePassword(password);
      router.replace("/(tabs)/home");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update password. Your recovery link may have expired.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScreenContainer>
      <Card>
        <Text style={styles.title}>{t.auth.newPasswordTitle}</Text>
        <InputField
          label={t.auth.password}
          value={password}
          onChangeText={setPassword}
          isPassword
          placeholder="Minimum 8 characters"
        />
        <InputField
          label={t.auth.confirmPassword}
          value={confirm}
          onChangeText={setConfirm}
          isPassword
          placeholder="Re-enter password"
        />
        {error ? <Text style={styles.errorText}>{error}</Text> : null}
        <PrimaryButton
          label={t.auth.updatePassword}
          variant="accent"
          loading={busy}
          onPress={() => void handleUpdate()}
        />
        <PrimaryButton
          label={t.common.cancel}
          variant="outline"
          onPress={() => {
            clearPasswordRecovery();
            router.replace("/(auth)/sign-in");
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
  },
  errorText: {
    color: colors.danger,
    fontSize: 13,
  },
});
