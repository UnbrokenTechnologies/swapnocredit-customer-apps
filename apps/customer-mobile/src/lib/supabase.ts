import "react-native-url-polyfill/auto";
import { createClient } from "@supabase/supabase-js";
import { appEnv } from "./env";
import { secureSessionStorage } from "./secureStorage";

const fallbackUrl = "https://placeholder-project.supabase.co";
const fallbackKey = "placeholder-publishable-key-not-configured";

export const supabase = createClient(
  appEnv.supabaseUrl || fallbackUrl,
  appEnv.supabasePublishableKey || fallbackKey,
  {
    auth: {
      storage: secureSessionStorage,
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: false,
    },
  }
);
