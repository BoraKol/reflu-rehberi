import { auth } from '../firebase';
import { detectRedFlags } from '../engine/redFlagGuard';
import { matchFoodItem } from '../engine/triggerEngine';
import { clampSeverity } from '../lib/number';
import { isValidHHMM } from '../lib/time';
import type {
  LoggedFoodItem,
  LoggedSymptom,
  RedFlagDetectionResult,
  SymptomCode,
} from '../types/reflux';
import {
  downscaleImageInWorker,
  parseOfflineLogInWorker,
} from '../workers/analyticsWorkerClient';

export interface ParsedDraftResult {
  source: 'gemini' | 'manual';
  fallbackNotice?: string;
  foods: LoggedFoodItem[];
  timeHHMM: string | null;
  symptoms: LoggedSymptom[];
  notesSummary: string;
  redFlag: RedFlagDetectionResult;
}

const PARSE_ENDPOINT = '/api/parse-log';
const CSRF_HEADER_NAME = 'X-Requested-With';
const CSRF_HEADER_VALUE = 'RefluRehber';
const REQUEST_TIMEOUT_MS = 20_000;
const MAX_TEXT_LENGTH = 2000;
const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_SOURCE_IMAGE_BYTES = 15 * 1024 * 1024;
/** Longest edge after client-side downscaling (saves bandwidth, memory and tokens). */
const MAX_IMAGE_EDGE_PX = 1280;

const FALLBACK_NOTICES = {
  notConfigured:
    'Yapay zeka ayrıştırıcı şu an bağlı değil; kaydınız çevrimdışı yerel sözlükle ayrıştırıldı. Aşağıdan düzenleyebilirsiniz.',
  authRequiredForAi:
    'Önizleme / misafir modunda çevrimdışı yerel ayrıştırıcı kullanıldı. Yapay zeka ve fotoğraf ayrıştırma için doğrulanmış hesabınızla giriş yapabilirsiniz.',
  unreachable: 'Ayrıştırma servisine ulaşılamadı; çevrimdışı yerel ayrıştırıcı kullanıldı.',
  network:
    'Ağ bağlantısı kurulamadı; metniniz çevrimdışı yerel eşleştirme ile ayrıştırıldı. Aşağıdaki etiketleri kontrol edebilirsiniz.',
} as const;

function readAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(new Error('Görsel yüklenirken hata oluştu.'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Downscales large photos to MAX_IMAGE_EDGE_PX as JPEG.
 * First attempts off-thread `OffscreenCanvas` inside the dedicated Web Worker so
 * decoding 12 MB phone photos never freezes the UI thread; falls back to main-thread
 * canvas only when `OffscreenCanvas` is unavailable.
 */
async function downscaleImage(file: File): Promise<Blob> {
  if (typeof OffscreenCanvas !== 'undefined' && typeof createImageBitmap === 'function') {
    try {
      const workerBlob = await downscaleImageInWorker(file, MAX_IMAGE_EDGE_PX);
      if (workerBlob !== file || file.size < 1_500_000) {
        return workerBlob;
      }
    } catch {
      // Fall through to main-thread canvas fallback
    }
  }

  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return file;
  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(file);
    const scale = Math.min(1, MAX_IMAGE_EDGE_PX / Math.max(bitmap.width, bitmap.height));
    if (scale === 1 && file.size < 1_500_000) return file;

    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', 0.82)
    );
    canvas.width = canvas.height = 0; // release backing store early
    return blob ?? file;
  } catch {
    return file;
  } finally {
    bitmap?.close();
  }
}

export async function fileToBase64(file: File): Promise<{ base64: string; mimeType: string }> {
  if (!ALLOWED_IMAGE_MIMES.has(file.type)) {
    throw new Error('Desteklenmeyen görsel formatı. JPEG, PNG veya WebP kullanın.');
  }
  if (file.size > MAX_SOURCE_IMAGE_BYTES) {
    throw new Error('Fotoğraf boyutu çok büyük.');
  }
  const blob = await downscaleImage(file);
  const result = await readAsDataUrl(blob);
  const commaIdx = result.indexOf(',');
  if (commaIdx === -1) throw new Error('Görsel okunamadı.');
  return {
    base64: result.slice(commaIdx + 1),
    mimeType: blob.type && ALLOWED_IMAGE_MIMES.has(blob.type) ? blob.type : file.type,
  };
}

/** DRY: builds the deterministic offline draft off the UI thread via Web Worker. */
async function buildOfflineDraft(
  text: string,
  fallbackNotice?: string
): Promise<ParsedDraftResult> {
  const offline = await parseOfflineLogInWorker(text);
  return {
    source: 'manual',
    fallbackNotice,
    foods: offline.foods,
    timeHHMM: offline.timeHHMM,
    symptoms: offline.symptoms,
    notesSummary: offline.notesSummary,
    redFlag: offline.redFlag,
  };
}

interface ParseApiResponse {
  foods?: unknown;
  timeHHMM?: unknown;
  symptoms?: unknown;
  notesSummary?: unknown;
  code?: string;
  error?: string;
}

function mapApiResponse(data: ParseApiResponse, redFlag: RedFlagDetectionResult): ParsedDraftResult {
  const rawFoods = Array.isArray(data.foods) ? data.foods : [];
  const rawSymptoms = Array.isArray(data.symptoms) ? data.symptoms : [];
  return {
    source: 'gemini',
    foods: rawFoods.map((f) => matchFoodItem(String(f))),
    timeHHMM: isValidHHMM(data.timeHHMM) ? data.timeHHMM : null,
    symptoms: rawSymptoms.map((s: { code: SymptomCode; severity: unknown }) => ({
      code: s.code,
      severity: clampSeverity(s.severity),
    })),
    notesSummary: typeof data.notesSummary === 'string' ? data.notesSummary : '',
    redFlag,
  };
}

async function getVerifiedUserIdToken(): Promise<string | null> {
  const current = auth.currentUser;
  if (!current || !current.emailVerified) return null;
  try {
    return await current.getIdToken();
  } catch {
    return null;
  }
}

/**
 * Natural-language & meal photo parser client.
 * - Runs deterministic Red Flag Guardrail + offline NLP in a dedicated Web Worker.
 * - Calls `/api/parse-log` ONLY with a verified Firebase Auth Bearer token + anti-CSRF header
 *   so the backend endpoint is never exposed to unauthenticated external abuse.
 */
export async function parseNaturalLanguageEntry(params: {
  text: string;
  imageFile?: File | null;
  forceOffline?: boolean;
  signal?: AbortSignal;
}): Promise<ParsedDraftResult> {
  const trimmedText = params.text.trim().slice(0, MAX_TEXT_LENGTH);

  if (params.forceOffline || (!params.imageFile && trimmedText.length === 0)) {
    return buildOfflineDraft(trimmedText);
  }

  // SECURITY: never hit protected AI endpoint without a verified Firebase ID Token
  const idToken = await getVerifiedUserIdToken();
  if (!idToken) {
    return buildOfflineDraft(
      trimmedText,
      params.imageFile ? FALLBACK_NOTICES.authRequiredForAi : undefined
    );
  }

  const redFlag = detectRedFlags(trimmedText);
  const imagePayload = params.imageFile
    ? await fileToBase64(params.imageFile).then(({ base64, mimeType }) => ({
        imageBase64: base64,
        imageMimeType: mimeType,
      }))
    : {};

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  const onExternalAbort = () => controller.abort();
  params.signal?.addEventListener('abort', onExternalAbort, { once: true });

  try {
    const response = await fetch(PARSE_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
        Authorization: `Bearer ${idToken}`,
      },
      credentials: 'same-origin',
      body: JSON.stringify({ text: trimmedText, ...imagePayload }),
      signal: controller.signal,
    });

    const data: ParseApiResponse = await response.json().catch(() => ({}));
    if (!response.ok) {
      const notice =
        data.code === 'GEMINI_NOT_CONFIGURED'
          ? FALLBACK_NOTICES.notConfigured
          : typeof data.error === 'string'
            ? `${data.error.slice(0, 200)} Çevrimdışı yerel ayrıştırıcı kullanıldı.`
            : FALLBACK_NOTICES.unreachable;
      return buildOfflineDraft(trimmedText, notice);
    }
    return mapApiResponse(data, redFlag);
  } catch {
    return buildOfflineDraft(trimmedText, FALLBACK_NOTICES.network);
  } finally {
    clearTimeout(timeout);
    params.signal?.removeEventListener('abort', onExternalAbort);
  }
}
