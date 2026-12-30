import React, { useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputProps,
  type ViewStyle,
} from "react-native";
import { Eye, EyeOff } from "lucide-react-native";
import { colors, radius, spacing, touchTargetMin } from "@/theme/tokens";

export function Card({ children, style }: { children: React.ReactNode; style?: ViewStyle }) {
  return <View style={[styles.card, style]}>{children}</View>;
}

interface ButtonProps {
  label: string;
  onPress: () => void;
  variant?: "primary" | "accent" | "outline" | "danger" | "ghost";
  disabled?: boolean;
  loading?: boolean;
  icon?: React.ReactNode;
  style?: ViewStyle;
}

export function PrimaryButton({
  label,
  onPress,
  variant = "accent",
  disabled = false,
  loading = false,
  icon,
  style,
}: ButtonProps) {
  const isDisabled = disabled || loading;
  return (
    <Pressable
      onPress={onPress}
      disabled={isDisabled}
      accessibilityRole="button"
      accessibilityState={{ disabled: isDisabled, busy: loading }}
      style={({ pressed }) => [
        styles.buttonBase,
        variant === "primary" && styles.btnPrimary,
        variant === "accent" && styles.btnAccent,
        variant === "outline" && styles.btnOutline,
        variant === "danger" && styles.btnDanger,
        variant === "ghost" && styles.btnGhost,
        isDisabled && styles.btnDisabled,
        pressed && !isDisabled && styles.btnPressed,
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator
          color={variant === "outline" || variant === "ghost" ? colors.navy800 : colors.white}
          size="small"
        />
      ) : (
        <View style={styles.btnInner}>
          {icon}
          <Text
            style={[
              styles.btnText,
              (variant === "outline" || variant === "ghost") && styles.btnTextDark,
              variant === "danger" && styles.btnTextWhite,
            ]}
          >
            {label}
          </Text>
        </View>
      )}
    </Pressable>
  );
}

interface InputFieldProps extends TextInputProps {
  label: string;
  error?: string;
  helper?: string;
  isPassword?: boolean;
}

export function InputField({
  label,
  error,
  helper,
  isPassword,
  style,
  ...rest
}: InputFieldProps) {
  const [hidden, setHidden] = useState(Boolean(isPassword));
  return (
    <View style={styles.fieldWrap}>
      <Text style={styles.label}>{label}</Text>
      <View style={[styles.inputRow, error ? styles.inputRowError : null]}>
        <TextInput
          placeholderTextColor={colors.textMuted}
          secureTextEntry={isPassword ? hidden : rest.secureTextEntry}
          style={[styles.input, style]}
          {...rest}
        />
        {isPassword ? (
          <Pressable
            onPress={() => setHidden((prev) => !prev)}
            accessibilityLabel={hidden ? "Show password" : "Hide password"}
            style={styles.eyeButton}
          >
            {hidden ? <Eye size={20} color={colors.textMuted} /> : <EyeOff size={20} color={colors.textMuted} />}
          </Pressable>
        ) : null}
      </View>
      {error ? (
        <Text style={styles.errorText}>{error}</Text>
      ) : helper ? (
        <Text style={styles.helperText}>{helper}</Text>
      ) : null}
    </View>
  );
}

export function StatusBadge({
  label,
  tone = "neutral",
}: {
  label: string;
  tone?: "success" | "warning" | "danger" | "info" | "neutral";
}) {
  const toneStyle =
    tone === "success"
      ? { bg: colors.green100, fg: colors.green700 }
      : tone === "warning"
        ? { bg: colors.warningBg, fg: colors.warning }
        : tone === "danger"
          ? { bg: colors.dangerBg, fg: colors.danger }
          : tone === "info"
            ? { bg: colors.infoBg, fg: colors.info }
            : { bg: colors.surfaceMuted, fg: colors.textSecondary };

  return (
    <View style={[styles.badge, { backgroundColor: toneStyle.bg }]}>
      <Text style={[styles.badgeText, { color: toneStyle.fg }]}>{label}</Text>
    </View>
  );
}

export function SkeletonBox({ height = 72 }: { height?: number }) {
  return <View style={[styles.skeleton, { height }]} />;
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  buttonBase: {
    minHeight: touchTargetMin,
    borderRadius: radius.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    alignItems: "center",
    justifyContent: "center",
  },
  btnPrimary: {
    backgroundColor: colors.navy800,
  },
  btnAccent: {
    backgroundColor: colors.green600,
  },
  btnOutline: {
    backgroundColor: colors.white,
    borderWidth: 1.5,
    borderColor: colors.navy800,
  },
  btnDanger: {
    backgroundColor: colors.danger,
  },
  btnGhost: {
    backgroundColor: "transparent",
  },
  btnDisabled: {
    opacity: 0.5,
  },
  btnPressed: {
    opacity: 0.85,
  },
  btnInner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.sm,
  },
  btnText: {
    color: colors.white,
    fontSize: 15,
    fontWeight: "700",
  },
  btnTextDark: {
    color: colors.navy800,
  },
  btnTextWhite: {
    color: colors.white,
  },
  fieldWrap: {
    gap: 6,
  },
  label: {
    color: colors.textPrimary,
    fontSize: 14,
    fontWeight: "600",
  },
  inputRow: {
    minHeight: touchTargetMin,
    flexDirection: "row",
    alignItems: "center",
    borderRadius: radius.md,
    borderWidth: 1.25,
    borderColor: colors.borderStrong,
    backgroundColor: colors.white,
    paddingHorizontal: spacing.md,
  },
  inputRowError: {
    borderColor: colors.danger,
  },
  input: {
    flex: 1,
    color: colors.textPrimary,
    fontSize: 16,
    paddingVertical: spacing.sm,
  },
  eyeButton: {
    minWidth: 40,
    minHeight: 40,
    alignItems: "center",
    justifyContent: "center",
  },
  errorText: {
    color: colors.danger,
    fontSize: 12,
    fontWeight: "500",
  },
  helperText: {
    color: colors.textMuted,
    fontSize: 12,
  },
  badge: {
    alignSelf: "flex-start",
    paddingHorizontal: spacing.md,
    paddingVertical: 4,
    borderRadius: radius.full,
  },
  badgeText: {
    fontSize: 12,
    fontWeight: "700",
  },
  skeleton: {
    width: "100%",
    borderRadius: radius.lg,
    backgroundColor: colors.surfaceMuted,
  },
});
