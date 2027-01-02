import React, { createContext, useContext, useEffect, useRef, useState } from "react";
import { AppState, type AppStateStatus } from "react-native";
import * as Linking from "expo-linking";
import type { Session, User } from "@supabase/supabase-js";
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";
import { appEnv } from "@/lib/env";
import { upsertCustomerProfile } from "@/lib/api";
import { clearAllCustomerTempFiles } from "@/lib/tempCleanup";

interface AuthContextValue {
  user: User | null;
  session: Session | null;
  loading: boolean;
  isPasswordRecovery: boolean;
  clearPasswordRecovery: () => void;
  signUp: (params: {
    fullName: string;
    email: string;
    phone: string;
    password: string;
    language: "en" | "bn";
  }) => Promise<{ needsVerification: boolean }>;
  signIn: (email: string, password: string) => Promise<void>;
  resendVerificationEmail: (email: string) => Promise<void>;
  sendPasswordReset: (email: string) => Promise<void>;
  updatePassword: (newPassword: string) => Promise<void>;
  refreshSession: () => Promise<User | null>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

const ALLOWED_REDIRECT_PATHS = new Set(["auth/callback", "auth/reset-password", "verify", "reset-password"]);

export function validateDeepLinkUrl(rawUrl: string | null): URL | null {
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "swapnocredit:") return null;
    const path = `${parsed.host}${parsed.pathname}`.replace(/^\/+/, "");
    if (!ALLOWED_REDIRECT_PATHS.has(path)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const [session, setSession] = useState<Session | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [isPasswordRecovery, setIsPasswordRecovery] = useState(false);
  const prevUserIdRef = useRef<string | undefined>(undefined);

  useEffect(() => {
    let mounted = true;

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (!mounted) return;
      const prevUserId = prevUserIdRef.current;
      const nextUserId = nextSession?.user?.id;
      prevUserIdRef.current = nextUserId;

      if (prevUserId && prevUserId !== nextUserId) {
        queryClient.clear();
        clearAllCustomerTempFiles();
      }
      if (event === "SIGNED_OUT") {
        queryClient.clear();
        clearAllCustomerTempFiles();
      }
      if (event === "PASSWORD_RECOVERY") {
        setIsPasswordRecovery(true);
      }

      setSession(nextSession);
      setUser(nextSession?.user ?? null);
      setLoading(false);
    });

    const loadingFailsafe = setTimeout(() => {
      if (mounted) setLoading(false);
    }, 5000);

    supabase.auth
      .getSession()
      .then(({ data }) => {
        if (!mounted) return;
        clearTimeout(loadingFailsafe);
        setSession(data.session);
        setUser(data.session?.user ?? null);
        setLoading(false);
      })
      .catch(() => {
        clearTimeout(loadingFailsafe);
        if (mounted) setLoading(false);
      });

    const appStateSub = AppState.addEventListener("change", (state: AppStateStatus) => {
      if (state === "active") {
        supabase.auth.startAutoRefresh();
      } else {
        supabase.auth.stopAutoRefresh();
      }
    });

    const handleIncomingUrl = async (url: string | null) => {
      const parsed = validateDeepLinkUrl(url);
      if (!parsed) return;
      const code = parsed.searchParams.get("code");
      const hashParams = new URLSearchParams(parsed.hash.replace(/^#/, ""));
      const accessToken = hashParams.get("access_token") ?? parsed.searchParams.get("access_token");
      const refreshToken = hashParams.get("refresh_token") ?? parsed.searchParams.get("refresh_token");
      const linkType = hashParams.get("type") ?? parsed.searchParams.get("type");

      if (linkType === "recovery" || parsed.pathname.includes("reset-password") || parsed.host === "auth") {
        if (url?.includes("reset-password")) setIsPasswordRecovery(true);
      }

      if (code) {
        await supabase.auth.exchangeCodeForSession(code).catch(() => undefined);
      } else if (accessToken && refreshToken) {
        await supabase.auth.setSession({ access_token: accessToken, refresh_token: refreshToken }).catch(() => undefined);
      }
    };

    Linking.getInitialURL().then(handleIncomingUrl).catch(() => undefined);
    const urlSub = Linking.addEventListener("url", (event) => {
      void handleIncomingUrl(event.url);
    });

    return () => {
      mounted = false;
      clearTimeout(loadingFailsafe);
      subscription.unsubscribe();
      appStateSub.remove();
      urlSub.remove();
    };
  }, [queryClient]);

  const signUp: AuthContextValue["signUp"] = async ({ fullName, email, phone, password, language }) => {
    const redirectTo = Linking.createURL("auth/callback");
    const { data, error } = await supabase.auth.signUp({
      email: email.trim(),
      password,
      options: {
        emailRedirectTo: redirectTo,
        data: {
          account_type: "customer",
          full_name: fullName.trim(),
          phone: phone.trim(),
          preferred_language: language,
          terms_version: appEnv.termsVersion,
          privacy_version: appEnv.privacyVersion,
        },
      },
    });
    if (error) throw error;

    if (data.session) {
      await upsertCustomerProfile({
        fullName: fullName.trim(),
        phone: phone.trim(),
        preferredLanguage: language,
        termsVersion: appEnv.termsVersion,
        privacyVersion: appEnv.privacyVersion,
      }).catch(() => undefined);
      await queryClient.invalidateQueries({ queryKey: ["member-profile"] });
    }

    return { needsVerification: !data.session };
  };

  const signIn = async (email: string, password: string) => {
    queryClient.clear();
    clearAllCustomerTempFiles();
    const { data, error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    if (error) throw error;

    if (data.user) {
      const meta = data.user.user_metadata ?? {};
      const fullName = String(meta.full_name ?? data.user.email?.split("@")[0] ?? "Customer");
      const phone = typeof meta.phone === "string" ? meta.phone : undefined;
      const lang = meta.preferred_language === "bn" ? "bn" : "en";
      await upsertCustomerProfile({
        fullName,
        phone,
        preferredLanguage: lang,
        termsVersion: appEnv.termsVersion,
        privacyVersion: appEnv.privacyVersion,
      }).catch(() => undefined);
      await queryClient.invalidateQueries({ queryKey: ["member-profile"] });
    }
  };

  const resendVerificationEmail = async (email: string) => {
    const { error } = await supabase.auth.resend({
      type: "signup",
      email: email.trim(),
      options: { emailRedirectTo: Linking.createURL("auth/callback") },
    });
    if (error) throw error;
  };

  const sendPasswordReset = async (email: string) => {
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: Linking.createURL("auth/reset-password"),
    });
    if (error) throw error;
  };

  const updatePassword = async (newPassword: string) => {
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    if (error) throw error;
    setIsPasswordRecovery(false);
  };

  const refreshSession = async (): Promise<User | null> => {
    const { data, error } = await supabase.auth.refreshSession();
    if (error) throw error;
    setSession(data.session);
    setUser(data.user);
    return data.user;
  };

  const signOut = async () => {
    try {
      await supabase.auth.signOut();
    } finally {
      queryClient.clear();
      clearAllCustomerTempFiles();
      setSession(null);
      setUser(null);
      setIsPasswordRecovery(false);
    }
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        session,
        loading,
        isPasswordRecovery,
        clearPasswordRecovery: () => setIsPasswordRecovery(false),
        signUp,
        signIn,
        resendVerificationEmail,
        sendPasswordReset,
        updatePassword,
        refreshSession,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
