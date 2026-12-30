export const appEnv = {
  supabaseUrl: (process.env.EXPO_PUBLIC_SUPABASE_URL ?? "").trim(),
  supabasePublishableKey: (process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "").trim(),
  appEnv: (process.env.EXPO_PUBLIC_APP_ENV ?? "development").trim(),
  supportPhone: (process.env.EXPO_PUBLIC_SUPPORT_PHONE ?? "").trim(),
  supportEmail: (process.env.EXPO_PUBLIC_SUPPORT_EMAIL ?? "support@swapnocredit.com").trim(),
  privacyVersion: (process.env.EXPO_PUBLIC_PRIVACY_VERSION ?? "2026-12-v1").trim(),
  termsVersion: (process.env.EXPO_PUBLIC_TERMS_VERSION ?? "2026-12-v1").trim(),
};

export const isSupabaseConfigured =
  appEnv.supabaseUrl.startsWith("https://") &&
  !appEnv.supabaseUrl.includes("YOUR_TEST_PROJECT_REF") &&
  appEnv.supabasePublishableKey.length > 20 &&
  !appEnv.supabasePublishableKey.includes("YOUR_SUPABASE");
