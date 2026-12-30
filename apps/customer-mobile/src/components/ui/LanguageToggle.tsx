import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useI18n } from "@/i18n";
import { colors, radius, spacing } from "@/theme/tokens";

export function LanguageToggle({ onChanged }: { onChanged?: (lang: "en" | "bn") => void }) {
  const { language, setLanguage } = useI18n();

  const select = async (lang: "en" | "bn") => {
    await setLanguage(lang);
    onChanged?.(lang);
  };

  return (
    <View style={styles.wrap} accessibilityRole="radiogroup">
      <Pressable
        onPress={() => void select("en")}
        accessibilityRole="radio"
        accessibilityState={{ selected: language === "en" }}
        style={[styles.pill, language === "en" && styles.pillActive]}
      >
        <Text style={[styles.text, language === "en" && styles.textActive]}>English</Text>
      </Pressable>
      <Pressable
        onPress={() => void select("bn")}
        accessibilityRole="radio"
        accessibilityState={{ selected: language === "bn" }}
        style={[styles.pill, language === "bn" && styles.pillActive]}
      >
        <Text style={[styles.text, language === "bn" && styles.textActive]}>বাংলা</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flexDirection: "row",
    backgroundColor: colors.surfaceMuted,
    borderRadius: radius.full,
    padding: 3,
    borderWidth: 1,
    borderColor: colors.border,
  },
  pill: {
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radius.full,
    minHeight: 34,
    justifyContent: "center",
  },
  pillActive: {
    backgroundColor: colors.navy800,
  },
  text: {
    color: colors.textPrimary,
    fontSize: 13,
    fontWeight: "600",
  },
  textActive: {
    color: colors.white,
  },
});
