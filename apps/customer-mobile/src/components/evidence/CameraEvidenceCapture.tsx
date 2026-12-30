import React, { useEffect, useRef, useState } from "react";
import {
  AppState,
  Image,
  Linking,
  Modal,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { CameraView, useCameraPermissions } from "expo-camera";
import { Camera, CheckCircle2, RefreshCw, Settings, ShieldAlert } from "lucide-react-native";
import { Card, PrimaryButton, StatusBadge } from "@/components/ui/Primitives";
import { colors, radius, spacing } from "@/theme/tokens";
import {
  issueCameraCaptureIntent,
  uploadEvidenceToEdgeFunction,
  type EvidenceDocumentRecord,
} from "@/lib/api";
import { processAndCompressImage, type ProcessedImageResult } from "@/lib/imageProcessor";
import { safeDeleteFile } from "@/lib/tempCleanup";
import { useI18n } from "@/i18n";

interface CameraEvidenceCaptureProps {
  purpose: "live_selfie" | "handwritten_signature";
  accessToken: string;
  draftId?: string | null;
  applicationId?: string | null;
  currentDoc?: EvidenceDocumentRecord;
  onUploaded: () => void;
  onSaveDraft?: () => void;
}

export function CameraEvidenceCapture({
  purpose,
  accessToken,
  draftId,
  applicationId,
  currentDoc,
  onUploaded,
  onSaveDraft,
}: CameraEvidenceCaptureProps) {
  const { t } = useI18n();
  const [permission, requestPermission] = useCameraPermissions();
  const [modalOpen, setModalOpen] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [intent, setIntent] = useState<{
    intent_id: string;
    nonce: string;
    idempotency_key: string;
  } | null>(null);
  const [preview, setPreview] = useState<ProcessedImageResult | null>(null);

  const cameraRef = useRef<CameraView>(null);
  const isSelfie = purpose === "live_selfie";
  const facing = isSelfie ? "front" : "back";

  // Release camera immediately if app moves to background
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      if (state !== "active" && modalOpen && !preview) {
        setModalOpen(false);
        setCameraReady(false);
      }
    });
    return () => sub.remove();
  }, [modalOpen, preview]);

  // Cleanup temp file on unmount
  useEffect(() => {
    return () => {
      if (preview?.uri) safeDeleteFile(preview.uri);
    };
  }, [preview?.uri]);

  const startCaptureSession = async () => {
    setErrorMsg(null);
    if (preview?.uri) {
      safeDeleteFile(preview.uri);
      setPreview(null);
    }

    const perm = permission?.granted ? permission : await requestPermission();
    if (!perm.granted) {
      setErrorMsg(
        perm.canAskAgain
          ? "Camera permission is required for live capture. Tap Retry to allow camera access."
          : "Camera permission is disabled. Open device Settings to allow camera access or save your draft."
      );
      return;
    }

    try {
      const issued = await issueCameraCaptureIntent({
        draftId,
        applicationId,
        purpose,
      });
      setIntent({
        intent_id: issued.intent_id,
        nonce: issued.nonce,
        idempotency_key: `${issued.intent_id}-${Date.now()}`,
      });
      setCameraReady(false);
      setModalOpen(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not start camera capture session.");
    }
  };

  const handleShutter = async () => {
    if (!cameraReady || capturing || !cameraRef.current) return;
    setCapturing(true);
    setErrorMsg(null);
    let rawUri: string | null = null;
    try {
      const picture = await cameraRef.current.takePictureAsync({
        quality: 0.9,
        exif: false,
      });
      rawUri = picture.uri;

      // For handwritten signature, apply a landscape center crop around the white-paper guide
      const crop =
        !isSelfie && picture.width > 0 && picture.height > 0
          ? {
              originX: Math.round(picture.width * 0.08),
              originY: Math.round(picture.height * 0.25),
              width: Math.round(picture.width * 0.84),
              height: Math.round(picture.height * 0.5),
            }
          : undefined;

      const processed = await processAndCompressImage(rawUri, { crop });
      safeDeleteFile(rawUri);
      rawUri = null;
      setPreview(processed);
    } catch (err) {
      if (rawUri) safeDeleteFile(rawUri);
      setErrorMsg(err instanceof Error ? err.message : "Capture failed. Please try again.");
    } finally {
      setCapturing(false);
    }
  };

  const handleRetake = () => {
    if (preview?.uri) safeDeleteFile(preview.uri);
    setPreview(null);
    setModalOpen(false);
    // Require a fresh camera session & intent on retake
    void startCaptureSession();
  };

  const handleUsePhoto = async () => {
    if (!preview || !intent || uploading) return;
    setUploading(true);
    setErrorMsg(null);
    try {
      await uploadEvidenceToEdgeFunction({
        accessToken,
        fileUri: preview.uri,
        docType: purpose,
        docSide: "single",
        draftId,
        applicationId,
        intentId: intent.intent_id,
        intentNonce: intent.nonce,
        idempotencyKey: intent.idempotency_key,
      });
      safeDeleteFile(preview.uri);
      setPreview(null);
      setIntent(null);
      setModalOpen(false);
      onUploaded();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Upload failed. Check internet and retry.");
    } finally {
      setUploading(false);
    }
  };

  const closeModal = () => {
    if (preview?.uri) safeDeleteFile(preview.uri);
    setPreview(null);
    setCameraReady(false);
    setModalOpen(false);
  };

  const title = isSelfie ? t.apply.takeSelfie : t.apply.takeSignature;
  const instructions = isSelfie
    ? "Face the front camera in even daylight. Keep your full face inside the oval guide. No masks or sunglasses."
    : "Sign clearly in dark ink on plain white paper. Hold the rear camera steady in landscape orientation inside the rectangle.";

  const hasCaptured = Boolean(currentDoc);
  const needsCorrection = currentDoc?.review_state === "correction_requested";

  return (
    <Card>
      <View style={styles.headerRow}>
        <View style={styles.headerText}>
          <Text style={styles.title}>{title}</Text>
          <Text style={styles.subtitle}>
            {isSelfie ? "Front camera only · Fresh capture required" : "Rear camera only · White paper signature"}
          </Text>
        </View>
        <StatusBadge
          label={
            needsCorrection
              ? "Correction Needed"
              : hasCaptured
                ? `Captured (${Math.round((currentDoc?.byte_size ?? 0) / 1024)} KB)`
                : "Required"
          }
          tone={needsCorrection ? "warning" : hasCaptured ? "success" : "neutral"}
        />
      </View>

      <Text style={styles.notice}>{instructions}</Text>

      {needsCorrection && currentDoc?.customer_correction_reason ? (
        <View style={styles.correctionBox}>
          <ShieldAlert size={16} color={colors.warning} />
          <Text style={styles.correctionText}>{currentDoc.customer_correction_reason}</Text>
        </View>
      ) : null}

      {errorMsg ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{errorMsg}</Text>
          <View style={styles.errorActions}>
            <PrimaryButton
              label={t.common.retry}
              variant="outline"
              onPress={() => void startCaptureSession()}
              style={styles.smallBtn}
            />
            <PrimaryButton
              label={t.apply.openSettings}
              variant="outline"
              icon={<Settings size={16} color={colors.navy800} />}
              onPress={() => void Linking.openSettings()}
              style={styles.smallBtn}
            />
            {onSaveDraft ? (
              <PrimaryButton
                label={t.common.saveDraft}
                variant="ghost"
                onPress={onSaveDraft}
                style={styles.smallBtn}
              />
            ) : null}
          </View>
        </View>
      ) : null}

      <PrimaryButton
        label={hasCaptured ? `${t.apply.retake} (${isSelfie ? "Selfie" : "Signature"})` : title}
        variant={hasCaptured && !needsCorrection ? "outline" : "primary"}
        icon={
          hasCaptured ? (
            <RefreshCw size={18} color={needsCorrection ? colors.white : colors.navy800} />
          ) : (
            <Camera size={18} color={colors.white} />
          )
        }
        onPress={() => void startCaptureSession()}
      />

      <Modal visible={modalOpen} animationType="slide" onRequestClose={closeModal}>
        <View style={styles.modalRoot}>
          <View style={styles.modalTopBar}>
            <Text style={styles.modalTitle}>{title}</Text>
            <PrimaryButton label={t.common.cancel} variant="outline" onPress={closeModal} />
          </View>

          {preview ? (
            <View style={styles.previewWrap}>
              <Image source={{ uri: preview.uri }} style={styles.previewImage} resizeMode="contain" />
              <Text style={styles.legibilityNote}>
                {isSelfie
                  ? "Verify your face is sharp and well-lit with no glare."
                  : "Confirm your handwritten signature on plain white paper is dark, complete, and clearly legible."}
              </Text>
              <Text style={styles.metaText}>
                Compressed: {Math.round(preview.byteSize / 1024)} KB · {preview.width}×{preview.height}px
              </Text>
              {errorMsg ? <Text style={styles.modalError}>{errorMsg}</Text> : null}
              <View style={styles.previewButtons}>
                <PrimaryButton
                  label={t.apply.retake}
                  variant="outline"
                  onPress={handleRetake}
                  disabled={uploading}
                  style={styles.flexBtn}
                />
                <PrimaryButton
                  label={t.apply.usePhoto}
                  variant="accent"
                  loading={uploading}
                  icon={<CheckCircle2 size={18} color={colors.white} />}
                  onPress={() => void handleUsePhoto()}
                  style={styles.flexBtn}
                />
              </View>
            </View>
          ) : (
            <View style={styles.cameraContainer}>
              <CameraView
                ref={cameraRef}
                style={styles.camera}
                facing={facing}
                onCameraReady={() => setCameraReady(true)}
                onMountError={(e) => setErrorMsg(e.message || "Camera unavailable on this device.")}
              />
              <View pointerEvents="none" style={styles.guideOverlay}>
                <View style={isSelfie ? styles.faceGuide : styles.signatureGuide} />
                <Text style={styles.guideCaption}>
                  {isSelfie ? "Align face inside oval" : "Hold plain white paper horizontally inside box"}
                </Text>
              </View>
              <View style={styles.shutterBar}>
                <PrimaryButton
                  label={capturing ? "Processing…" : cameraReady ? "Capture Photo" : "Preparing camera…"}
                  variant="accent"
                  disabled={!cameraReady || capturing}
                  loading={capturing}
                  icon={<Camera size={20} color={colors.white} />}
                  onPress={() => void handleShutter()}
                  style={styles.shutterBtn}
                />
              </View>
            </View>
          )}
        </View>
      </Modal>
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
  notice: {
    fontSize: 13,
    color: colors.textSecondary,
    lineHeight: 19,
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
  errorBox: {
    backgroundColor: colors.dangerBg,
    borderRadius: radius.md,
    padding: spacing.md,
    gap: spacing.sm,
  },
  errorText: {
    color: colors.danger,
    fontSize: 13,
  },
  errorActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.sm,
  },
  smallBtn: {
    minHeight: 40,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
  },
  modalRoot: {
    flex: 1,
    backgroundColor: colors.navy950,
    paddingTop: 48,
  },
  modalTopBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.md,
    gap: spacing.md,
  },
  modalTitle: {
    flex: 1,
    color: colors.white,
    fontSize: 16,
    fontWeight: "700",
  },
  cameraContainer: {
    flex: 1,
    position: "relative",
  },
  camera: {
    flex: 1,
  },
  guideOverlay: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "center",
    padding: spacing.xl,
  },
  faceGuide: {
    width: 230,
    height: 300,
    borderRadius: 140,
    borderWidth: 3,
    borderColor: "#4ADE80",
    backgroundColor: "transparent",
  },
  signatureGuide: {
    width: "92%",
    aspectRatio: 2.2,
    borderRadius: radius.md,
    borderWidth: 3,
    borderColor: "#4ADE80",
    backgroundColor: "transparent",
  },
  guideCaption: {
    marginTop: spacing.md,
    color: colors.white,
    backgroundColor: "rgba(15,34,51,0.75)",
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    borderRadius: radius.full,
    fontSize: 13,
    fontWeight: "600",
  },
  shutterBar: {
    padding: spacing.lg,
    backgroundColor: colors.navy950,
  },
  shutterBtn: {
    width: "100%",
  },
  previewWrap: {
    flex: 1,
    padding: spacing.lg,
    gap: spacing.md,
    backgroundColor: colors.background,
  },
  previewImage: {
    flex: 1,
    borderRadius: radius.lg,
    backgroundColor: colors.navy950,
  },
  legibilityNote: {
    fontSize: 14,
    color: colors.textPrimary,
    fontWeight: "600",
  },
  metaText: {
    fontSize: 12,
    color: colors.textMuted,
  },
  modalError: {
    color: colors.danger,
    fontSize: 13,
  },
  previewButtons: {
    flexDirection: "row",
    gap: spacing.md,
  },
  flexBtn: {
    flex: 1,
  },
});
