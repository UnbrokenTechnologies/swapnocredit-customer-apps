import React, { useState } from "react";
import { Pressable, StyleSheet, Switch, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useForm, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { ScreenContainer } from "@/components/ui/ScreenContainer";
import { Card, InputField, PrimaryButton } from "@/components/ui/Primitives";
import { registerSchema } from "@/domain/validation";
import { useAuth } from "@/contexts/AuthContext";
import { useI18n } from "@/i18n";
import { colors, spacing } from "@/theme/tokens";
import { appEnv } from "@/lib/env";

type RegisterForm = {
  fullName: string;
  email: string;
  phone: string;
  password: string;
  confirmPassword: string;
  acceptedTerms: boolean;
};

export default function RegisterScreen() {
  const router = useRouter();
  const { signUp } = useAuth();
  const { t, language } = useI18n();
  const [serverError, setServerError] = useState<string | null>(null);

  const {
    control,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<RegisterForm>({
    resolver: zodResolver(registerSchema),
    defaultValues: {
      fullName: "",
      email: "",
      phone: "",
      password: "",
      confirmPassword: "",
      acceptedTerms: false,
    },
  });

  const onSubmit = async (values: RegisterForm) => {
    setServerError(null);
    try {
      const result = await signUp({
        fullName: values.fullName,
        email: values.email,
        phone: values.phone,
        password: values.password,
        language,
      });
      if (result.needsVerification) {
        router.replace({
          pathname: "/(auth)/verify-email",
          params: { email: values.email.trim() },
        });
      }
    } catch (err) {
      setServerError(err instanceof Error ? err.message : "Registration failed. Please try again.");
    }
  };

  return (
    <ScreenContainer>
      <Card>
        <Text style={styles.heading}>{t.auth.register}</Text>

        <Controller
          control={control}
          name="fullName"
          render={({ field: { onChange, value } }) => (
            <InputField
              label={t.auth.fullName}
              value={value}
              onChangeText={onChange}
              placeholder="Aarav Das"
              error={errors.fullName?.message}
            />
          )}
        />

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
              placeholder="you@example.com"
              error={errors.email?.message}
            />
          )}
        />

        <Controller
          control={control}
          name="phone"
          render={({ field: { onChange, value } }) => (
            <InputField
              label={t.auth.mobileNumber}
              value={value}
              onChangeText={onChange}
              keyboardType="number-pad"
              maxLength={10}
              placeholder="9876543210"
              helper="Used for borrower contact and staff verification."
              error={errors.phone?.message}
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
              placeholder="Minimum 8 characters"
              error={errors.password?.message}
            />
          )}
        />

        <Controller
          control={control}
          name="confirmPassword"
          render={({ field: { onChange, value } }) => (
            <InputField
              label={t.auth.confirmPassword}
              value={value}
              onChangeText={onChange}
              isPassword
              placeholder="Re-enter password"
              error={errors.confirmPassword?.message}
            />
          )}
        />

        <Controller
          control={control}
          name="acceptedTerms"
          render={({ field: { onChange, value } }) => (
            <View style={styles.consentWrap}>
              <View style={styles.consentRow}>
                <Switch
                  value={value}
                  onValueChange={onChange}
                  trackColor={{ false: colors.borderStrong, true: colors.green600 }}
                  thumbColor={colors.white}
                />
                <Text style={styles.consentLabel}>
                  {t.auth.acceptTermsLabel} ({appEnv.privacyVersion} / {appEnv.termsVersion})
                </Text>
              </View>
              {errors.acceptedTerms ? (
                <Text style={styles.errorText}>{errors.acceptedTerms.message}</Text>
              ) : null}
            </View>
          )}
        />

        {serverError ? <Text style={styles.errorText}>{serverError}</Text> : null}

        <PrimaryButton
          label={t.auth.register}
          variant="accent"
          loading={isSubmitting}
          onPress={handleSubmit(onSubmit)}
        />
      </Card>

      <View style={styles.footerRow}>
        <Text style={styles.footerText}>{t.auth.haveAccount}</Text>
        <Pressable onPress={() => router.replace("/(auth)/sign-in")}>
          <Text style={styles.linkText}>{t.auth.signIn}</Text>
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
  consentWrap: {
    gap: 4,
    paddingVertical: spacing.xs,
  },
  consentRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
  },
  consentLabel: {
    flex: 1,
    color: colors.textPrimary,
    fontSize: 13,
    lineHeight: 18,
  },
  errorText: {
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
  linkText: {
    color: colors.navy800,
    fontWeight: "700",
    fontSize: 14,
  },
});
