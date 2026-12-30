import React, { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import * as ImagePicker from "expo-image-picker";
import * as DocumentPicker from "expo-document-picker";
import { Camera, FileImage, FolderOpen, ShieldAlert } from "lucide-react-native";
import { Card, PrimaryButton, StatusBadge } from "@/components/ui/Primitives";
import { colors, radius, spacing } from "@/theme/tokens";
import { processAndCompressImage } from "@/lib/imageProcessor";
import { uploadEvidenceToEdgeFunction, type EvidenceDocumentRecord } from "@/lib/api";
import { safeDeleteFile } from "@/lib/tempCleanup";
import { useI18n } from "@/i18n";

interface DocumentSlotUploaderProps {
  title: string;
  subtitle: string;
  docType: "aadhaar" | "pan" | "bank_proof";
  docSide?: "single" | "front" | "back";
  bankSubtype?: "passbook" | "cancelled_cheque";
  onBankSubtypeChange?: (next: "passbook" | "cancelled_cheque") => void;
  accessToken: string;
  draftId?: string | null;
  applicationId?: string | null;
  currentDoc?: EvidenceDocumentRecord;
  onUploaded: () => void;
}

export function DocumentSlotUploader({
  title,
  subtitle,
  docType,
  docSide = "single",
  bankSubtype = "passbook",
  onBankSubtypeChange,
  accessToken,
  draftId,
  applicationId,
  currentDoc,
  onUploaded,
}: DocumentSlotUploaderProps) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const processAndUpload = async (sourceUri: string) => {
    setBusy(true);
    setErrorMsg(null);
    let compressedUri: string | null = null;
    try {
      const processed = await processAndCompressImage(sourceUri);
      compressedUri = processed.uri;
      await uploadEvidenceToEdgeFunction({
        accessToken,
        fileUri: compressedUri,
        docType,
        docSide,
        bankProofSubtype: docType === "bank_proof" ? bankSubtype : undefined,
        draftId,
        applicationId,
      });
      onUploaded();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not upload document. Please try another clear image.");
    } finally {
      if (compressedUri) safeDeleteFile(compressedUri);
      setBusy(false);
    }
  };

  /** Single-item system photo picker (Android Photo Picker / iOS PHPicker; no gallery scan). */
  const handlePickPhoto = async () => {
    setErrorMsg(null);
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        allowsMultipleSelection: false,
        quality: 1,
        exif: false,
      });
      if (result.canceled || !result.assets[0]?.uri) return;
      await processAndUpload(result.assets[0].uri);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Photo selection failed.");
    }
  };

  /** Single-item system file chooser for JPEG/PNG/HEIC documents. */
  const handlePickFile = async () => {
    setErrorMsg(null);
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ["image/jpeg", "image/png", "image/heic"],
        multiple: false,
        copyToCacheDirectory: true,
      });
      if (result.canceled || !result.assets[0]?.uri) return;
      const uri = result.assets[0].uri;
      try {
        await processAndUpload(uri);
      } finally {
        safeDeleteFile(uri);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "File selection failed.");
    }
  };

  /** Optional direct camera capture for selectable KYC documents. */
  const handleCamera = async () => {
    setErrorMsg(null);
    try {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) {
        setErrorMsg("Camera permission denied. Choose an image file instead or enable camera access.");
        return;
      }
      const result = await ImagePicker.launchCameraAsync({
        mediaTypes: ["images"],
        quality: 0.9,
        exif: false,
      });
      if (result.canceled || !result.assets[0]?.uri) return;
      await processAndUpload(result.assets[0].uri);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Camera capture failed.");
    }
  };

  const hasDoc = Boolean(currentDoc);
  const needsCorrection = currentDoc?.review_state === "correction_requested";

  return (
    <Card>
      <View style={styles.headerRow}>
        <View style={styles.headerText}>
          <Text style={styles.title}>{title}</Text>
          <Text style={styles.subtitle}>{subtitle}</Text>
        </View>
        <StatusBadge
          label={
            needsCorrection
              ? "Correction Needed"
              : hasDoc
                ? `Uploaded (${Math.round((currentDoc?.byte_size ?? 0) / 1024)} KB)`
                : "Required"
          }
          tone={needsCorrection ? "warning" : hasDoc ? "success" : "neutral"}
        />
      </View>

      {docType === "bank_proof" && onBankSubtypeChange ? (
        <View style={styles.subtypeRow}>
          <Pressable
            onPress={() => onBankSubtypeChange("passbook")}
            style={[styles.subtypeBtn, bankSubtype === "passbook" && styles.subtypeBtnActive]}
          >
            <Text style={[styles.subtypeText, bankSubtype === "passbook" && styles.subtypeTextActive]}>
              {t.apply.passbook}
            </Text>
          </Pressable>
          <Pressable
            onPress={() => onBankSubtypeChange("cancelled_cheque")}
            style={[styles.subtypeBtn, bankSubtype === "cancelled_cheque" && styles.subtypeBtnActive]}
          >
            <Text style={[styles.subtypeText, bankSubtype === "cancelled_cheque" && styles.subtypeTextActive]}>
              {t.apply.cancelledCheque}
            </Text>
          </Pressable>
        </View>
      ) : null}

      {needsCorrection && currentDoc?.customer_correction_reason ? (
        <View style={styles.correctionBox}>
          <ShieldAlert size={16} color={colors.warning} />
          <Text style={styles.correctionText}>{currentDoc.customer_correction_reason}</Text>
        </View>
      ) : null}

      {errorMsg ? <Text style={styles.errorText}>{errorMsg}</Text> : null}

      <View style={styles.actionsRow}>
        <PrimaryButton
          label={hasDoc ? t.apply.replace : t.apply.chooseImage}
          variant="outline"
          loading={busy}
          icon={<FileImage size={16} color={colors.navy800} />}
          onPress={() => void handlePickPhoto()}
          style={styles.actionBtn}
        />
        <PrimaryButton
          label="Files"
          variant="outline"
          disabled={busy}
          icon={<FolderOpen size={16} color={colors.navy800} />}
          onPress={() => void handlePickFile()}
          style={styles.actionBtn}
        />
        <PrimaryButton
          label={t.apply.useCamera}
          variant="primary"
          disabled={busy}
          icon={<Camera size={16} color={colors.white} />}
          onPress={() => void handleCamera()}
          style={styles.actionBtn}
        />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  headerRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    gap: spacing.sm,
  },
  headerText: {
    flex: 1,
  },
  title: {
    fontSize: 15,
    fontWeight: "700",
    color: colors.textPrimary,
  },
  subtitle: {
    fontSize: 12,
    color: colors.textMuted,
    marginTop: 2,
  },
  subtypeRow: {
    flexDirection: "row",
    gap: spacing.sm,
  },
  subtypeBtn: {
    flex: 1,
    minHeight: 42,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: spacing.sm,
  },
  subtypeBtnActive: {
    backgroundColor: colors.navy800,
    borderColor: colors.navy800,
  },
  subtypeText: {
    color: colors.textPrimary,
    fontSize: 13,
    fontWeight: "600",
  },
  subtypeTextActive: {
    color: colors.white,
  },
  correctionBox: {
    flexDirection: "row",
    gap: spacing.sm,
    padding: spacing.sm,
    borderRadius: radius.sm,
    backgroundColor: colors.warningBg,
  },
  correctionText: {
    flex: 1,
    color: colors.warning,
    fontSize: 12,
    fontWeight: "600",
  },
  errorText: {
    color: colors.danger,
    fontSize: 13,
  },
  actionsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.sm,
  },
  actionBtn: {
    flexGrow: 1,
    minHeight: 44,
    paddingHorizontal: spacing.md,
  },
});
