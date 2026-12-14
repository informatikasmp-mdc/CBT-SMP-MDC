/**
 * Cryptographic hashing, Fisher-Yates randomization, and client-side WebP image compression.
 */

export async function sha256Hex(input: string): Promise<string> {
  const encoder = new TextEncoder();
  const data = encoder.encode(input);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function generateId(prefix = 'id'): string {
  const randomPart = crypto.randomUUID().replace(/-/g, '').slice(0, 12);
  return `${prefix}_${Date.now().toString(36)}_${randomPart}`;
}

/**
 * Deterministic or pure Fisher-Yates shuffle that never mutates the input array.
 */
export function fisherYatesShuffle<T>(items: readonly T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export interface CompressedImageResult {
  dataUrl: string;
  originalBytes: number;
  compressedBytes: number;
  width: number;
  height: number;
}

/**
 * Compresses an uploaded image file to WebP on the client before storing.
 * Constrains max dimension to 900px and targets < 180KB for ultra-fast CBT loading.
 */
export async function compressImageToWebP(
  file: File,
  maxDimension = 900,
  initialQuality = 0.78
): Promise<CompressedImageResult> {
  const bitmap = await createImageBitmap(file);
  try {
    let { width, height } = bitmap;
    if (width > maxDimension || height > maxDimension) {
      const ratio = Math.min(maxDimension / width, maxDimension / height);
      width = Math.max(1, Math.round(width * ratio));
      height = Math.max(1, Math.round(height * ratio));
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Gagal membuat konteks kanvas untuk kompresi gambar.');
    }
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(bitmap, 0, 0, width, height);

    let quality = initialQuality;
    let dataUrl = canvas.toDataURL('image/webp', quality);
    // Step down quality if payload exceeds 190KB characters so Firestore doc stays lean
    while (dataUrl.length > 190000 && quality > 0.35) {
      quality = Math.max(0.35, quality - 0.12);
      dataUrl = canvas.toDataURL('image/webp', quality);
    }

    const compressedBytes = Math.round((dataUrl.length * 3) / 4);
    return {
      dataUrl,
      originalBytes: file.size,
      compressedBytes,
      width,
      height,
    };
  } finally {
    bitmap.close();
  }
}

export async function compressDataUrlToWebP(
  dataUrl: string,
  maxDimension = 900,
  initialQuality = 0.78
): Promise<string> {
  const trimmed = (dataUrl || '').trim();
  if (!trimmed.startsWith('data:image/')) return trimmed;
  try {
    const response = await fetch(trimmed);
    const blob = await response.blob();
    const file = new File([blob], 'embedded.png', { type: blob.type || 'image/png' });
    const compressed = await compressImageToWebP(file, maxDimension, initialQuality);
    return compressed.dataUrl;
  } catch {
    return trimmed.slice(0, 240000);
  }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
