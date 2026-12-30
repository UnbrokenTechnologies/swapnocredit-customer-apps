import { Platform } from "react-native";
import { Directory, File, Paths } from "expo-file-system";

const TEMP_EVIDENCE_DIR = "swapnocredit-temp-evidence";
const TEMP_PDF_DIR = "swapnocredit-temp-pdfs";

export function getTempEvidenceDir(): Directory | null {
  if (Platform.OS === "web") return null;
  const dir = new Directory(Paths.cache, TEMP_EVIDENCE_DIR);
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  return dir;
}

export function getTempPdfDir(): Directory | null {
  if (Platform.OS === "web") return null;
  const dir = new Directory(Paths.cache, TEMP_PDF_DIR);
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  return dir;
}

export function safeDeleteFile(uri?: string | null): void {
  if (!uri) return;
  if (Platform.OS === "web") {
    if (uri.startsWith("blob:") && typeof URL !== "undefined") {
      try {
        URL.revokeObjectURL(uri);
      } catch {
        // Ignore blob cleanup errors
      }
    }
    return;
  }
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch {
    // Ignore cleanup errors for already-removed temp files
  }
}

export function clearAllCustomerTempFiles(): void {
  if (Platform.OS === "web") return;
  for (const name of [TEMP_EVIDENCE_DIR, TEMP_PDF_DIR]) {
    try {
      const dir = new Directory(Paths.cache, name);
      if (dir.exists) dir.delete();
    } catch {
      // Best-effort temp cleanup on logout / account switch
    }
  }
}
