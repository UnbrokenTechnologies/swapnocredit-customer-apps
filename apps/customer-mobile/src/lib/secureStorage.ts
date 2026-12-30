import { Platform } from "react-native";
import * as SecureStore from "expo-secure-store";

const CHUNK_SIZE = 1600;
const STORE_OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

function sanitizeKey(key: string): string {
  return key.replace(/[^a-zA-Z0-9._-]/g, "_");
}

function getWebStorage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/**
 * OS-protected storage adapter compatible with Supabase JWT token sizes (> 2 KB).
 * Splits large session payloads across SecureStore chunks so tokens stay inside
 * iOS Keychain / Android Keystore and are excluded from device backups.
 * Falls back to browser localStorage on Expo Web.
 */
export const secureSessionStorage = {
  async getItem(rawKey: string): Promise<string | null> {
    const key = sanitizeKey(rawKey);
    if (Platform.OS === "web") {
      return getWebStorage()?.getItem(key) ?? null;
    }
    try {
      const countRaw = await SecureStore.getItemAsync(`${key}.chunks`, STORE_OPTIONS);
      if (!countRaw) {
        return await SecureStore.getItemAsync(key, STORE_OPTIONS);
      }
      const count = Number(countRaw);
      if (!Number.isInteger(count) || count <= 0) return null;
      const parts: string[] = [];
      for (let i = 0; i < count; i++) {
        const chunk = await SecureStore.getItemAsync(`${key}.c${i}`, STORE_OPTIONS);
        if (chunk === null) return null;
        parts.push(chunk);
      }
      return parts.join("");
    } catch {
      return null;
    }
  },

  async setItem(rawKey: string, value: string): Promise<void> {
    const key = sanitizeKey(rawKey);
    if (Platform.OS === "web") {
      getWebStorage()?.setItem(key, value);
      return;
    }
    const prevCountRaw = await SecureStore.getItemAsync(`${key}.chunks`, STORE_OPTIONS);
    const prevCount = prevCountRaw ? Number(prevCountRaw) : 0;

    if (value.length <= CHUNK_SIZE) {
      await SecureStore.setItemAsync(key, value, STORE_OPTIONS);
      await SecureStore.deleteItemAsync(`${key}.chunks`, STORE_OPTIONS);
      for (let i = 0; i < prevCount; i++) {
        await SecureStore.deleteItemAsync(`${key}.c${i}`, STORE_OPTIONS);
      }
      return;
    }

    const chunks: string[] = [];
    for (let i = 0; i < value.length; i += CHUNK_SIZE) {
      chunks.push(value.slice(i, i + CHUNK_SIZE));
    }

    for (let i = 0; i < chunks.length; i++) {
      await SecureStore.setItemAsync(`${key}.c${i}`, chunks[i]!, STORE_OPTIONS);
    }
    await SecureStore.setItemAsync(`${key}.chunks`, String(chunks.length), STORE_OPTIONS);
    await SecureStore.deleteItemAsync(key, STORE_OPTIONS);

    for (let i = chunks.length; i < prevCount; i++) {
      await SecureStore.deleteItemAsync(`${key}.c${i}`, STORE_OPTIONS);
    }
  },

  async removeItem(rawKey: string): Promise<void> {
    const key = sanitizeKey(rawKey);
    if (Platform.OS === "web") {
      getWebStorage()?.removeItem(key);
      return;
    }
    try {
      const countRaw = await SecureStore.getItemAsync(`${key}.chunks`, STORE_OPTIONS);
      const count = countRaw ? Number(countRaw) : 0;
      await SecureStore.deleteItemAsync(key, STORE_OPTIONS);
      await SecureStore.deleteItemAsync(`${key}.chunks`, STORE_OPTIONS);
      for (let i = 0; i < count; i++) {
        await SecureStore.deleteItemAsync(`${key}.c${i}`, STORE_OPTIONS);
      }
    } catch {
      // Best-effort secure cleanup
    }
  },
};
