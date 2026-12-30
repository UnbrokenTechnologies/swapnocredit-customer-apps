import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import { File } from "expo-file-system";
import { safeDeleteFile } from "./tempCleanup";

export const TARGET_IMAGE_BYTES = 300 * 1024; // 307,200 bytes (matches web imageResize.ts)
export const MAX_IMAGE_DIMENSION = 1600;
export const MAX_RAW_INPUT_BYTES = 18 * 1024 * 1024; // 18 MB upper bound before compression

export interface ProcessedImageResult {
  uri: string;
  width: number;
  height: number;
  byteSize: number;
  mimeType: "image/jpeg";
}

export interface CropRegion {
  originX: number;
  originY: number;
  width: number;
  height: number;
}

/**
 * Normalizes orientation, optionally crops, strips EXIF metadata by re-encoding,
 * and compresses JPEG to <= 300 KB (307,200 bytes) in line with web `imageResize.ts`.
 */
export async function processAndCompressImage(
  sourceUri: string,
  options?: { crop?: CropRegion; targetBytes?: number }
): Promise<ProcessedImageResult> {
  const targetBytes = options?.targetBytes ?? TARGET_IMAGE_BYTES;
  const sourceFile = new File(sourceUri);
  if (sourceFile.exists && sourceFile.size > MAX_RAW_INPUT_BYTES) {
    throw new Error("Selected image is too large (max 18 MB before compression).");
  }

  let currentWidth: number | undefined;
  let quality = 0.88;
  let lastTempUri: string | null = null;

  for (let attempt = 0; attempt < 10; attempt++) {
    const ctx = ImageManipulator.manipulate(sourceUri);
    if (attempt === 0 && options?.crop && options.crop.width > 50 && options.crop.height > 50) {
      ctx.crop(options.crop);
    }

    if (currentWidth) {
      ctx.resize({ width: currentWidth });
    } else {
      ctx.resize({ width: MAX_IMAGE_DIMENSION });
    }

    const rendered = await ctx.renderAsync();
    const saved = await rendered.saveAsync({
      compress: quality,
      format: SaveFormat.JPEG,
    });

    if (lastTempUri && lastTempUri !== saved.uri) {
      safeDeleteFile(lastTempUri);
    }
    lastTempUri = saved.uri;

    const outFile = new File(saved.uri);
    const byteSize = outFile.exists ? outFile.size : 0;

    if (byteSize > 0 && byteSize <= targetBytes) {
      return {
        uri: saved.uri,
        width: saved.width,
        height: saved.height,
        byteSize,
        mimeType: "image/jpeg",
      };
    }

    if (!currentWidth) {
      currentWidth = Math.min(MAX_IMAGE_DIMENSION, saved.width);
    }

    if (quality > 0.44) {
      quality = Math.max(0.4, quality - 0.14);
    } else {
      currentWidth = Math.round(currentWidth * 0.8);
      if (currentWidth < 320) break;
    }
  }

  if (lastTempUri) safeDeleteFile(lastTempUri);
  throw new Error("Image could not be compressed under 300 KB while keeping it readable. Please retake with better framing.");
}
