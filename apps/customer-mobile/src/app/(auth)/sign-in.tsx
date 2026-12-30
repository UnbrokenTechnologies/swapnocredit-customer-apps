import React, { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useForm, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { ScreenContainer } from "@/components/ui/ScreenContainer";
import { Card, InputField, PrimaryButton } from "@/components/ui/Primitives";
import { signInSchema } from "@/domain/validation";
import { useAuth } from "@/contexts/AuthContext";
import { useI18n } from "@/i18n";
import { colors, spacing } from "@/theme/tokens";

type SignInForm = { email: string; password: string };

export default function SignInScreen() {
  const router = useRouter();
  const { signIn } = useAuth();
  const { t } = useI18n();
  const [serverError, setServerError] = useState<string | null>(null);

  const {
    control,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<SignInForm>({
    resolver: zodResolver(signInSchema),
    defaultValues: { email: "", password: "" },
  });

  const onSubmit = async (values: SignInForm) => {
    setServerError(null);
    try {
      await signIn(values.email, values.password);
    } catch (err) {
      setServerError(err instanceof Error ? err.message : "Sign in failed. Please check your credentials.");
    }
  };

  return (
    <ScreenContainer>
      <Card>
        <Text style={styles.heading}>{t.auth.signIn}</Text>
        <Controller
          control={control}
          name="email"
          render={({ field: { onChange, value } }) => (
            <InputField
              label={t.auth.email}
              value={value}
              onChangeText={onChange}
              autoCapitalize="none"
              keyboardType="email-address"
              autoComplete="email"
              placeholder="borrower@example.com"
              error={errors.email?.message}
            />
          )}
        />
        <Controller
          control={control}
          name="password"
          render={({ field: { onChange, value } }) => (
            <InputField
              label={t.auth.password}
              value={value}
              onChangeText={onChange}
              isPassword
              autoComplete="password"
              placeholder="••••••••"
              error={errors.password?.message}
            />
          )}
        />

        <Pressable
          onPress={() => router.push("/(auth)/forgot-password")}
          style={styles.forgotLink}
        >
          <Text style={styles.linkText}>{t.auth.forgotPassword}</Text>
        </Pressable>

        {serverError ? <Text style={styles.serverError}>{serverError}</Text> : null}

        <PrimaryButton
          label={t.auth.signIn}
          variant="primary"
          loading={isSubmitting}
          onPress={handleSubmit(onSubmit)}
        />
      </Card>

      <View style={styles.footerRow}>
        <Text style={styles.footerText}>{t.auth.noAccount}</Text>
        <Pressable onPress={() => router.replace("/(auth)/register")}>
          <Text style={styles.linkText}>{t.auth.register}</Text>
        </Pressable>
      </View>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  heading: {
    fontSize: 20,
    fontWeight: "800",
    color: colors.textPrimary,
    marginBottom: spacing.xs,
  },
  forgotLink: {
    alignSelf: "flex-end",
    paddingVertical: 4,
  },
  linkText: {
    color: colors.navy800,
    fontWeight: "700",
    fontSize: 14,
  },
  serverError: {
    color: colors.danger,
    fontSize: 13,
    fontWeight: "600",
  },
  footerRow: {
    flexDirection: "row",
    justifyContent: "center",
    gap: spacing.xs,
    paddingVertical: spacing.sm,
  },
  footerText: {
    color: colors.textSecondary,
    fontSize: 14,
  },
});
