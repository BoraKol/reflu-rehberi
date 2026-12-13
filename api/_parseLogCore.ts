import { GoogleGenAI, Type } from '@google/genai';

const ALLOWED_SYMPTOM_CODES = [
  'HEARTBURN',
  'REGURGITATION',
  'UPPER_ABDOMINAL_PAIN',
  'NAUSEA',
  'NIGHT_SLEEP_DISRUPTION',
  'HOARSENESS',
  'THROAT_CLEARING',
  'EXCESS_THROAT_MUCUS',
  'POST_MEAL_COUGH',
  'PERSISTENT_COUGH',
  'GLOBUS_LUMP',
  'THROAT_IRRITATION',
] as const;

const ALLOWED_SYMPTOM_SET = new Set<string>(ALLOWED_SYMPTOM_CODES);
const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const HHMM_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;
const SAFE_HOST_REGEX = /^[a-zA-Z0-9.-]+(?::\d{1,5})?$/;
const BASE64_CHUNK_REGEX = /^[A-Za-z0-9+/=\r\n]+$/;
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS_REGEX = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

const MAX_BASE64_LENGTH = 5_500_000;
const MAX_RAW_BODY_LENGTH = 6_000_000;
const MAX_TEXT_LENGTH = 2000;
const GEMINI_TIMEOUT_MS = 25_000;
const MAX_CONCURRENT_PARSE = 12;

export const CSRF_HEADER_NAME = 'x-requested-with';
export const CSRF_HEADER_VALUE = 'RefluRehber';

const PARSER_SYSTEM_INSTRUCTION =
  'You are a structured data extraction parser ONLY. Never provide medical advice, diagnoses, treatment suggestions, or food safety judgments. Only extract mentioned foods, times, and map user-described symptoms strictly to the allowed enum values. Do not invent foods, symptoms, or pH numbers that are not explicitly mentioned or clearly visible in the meal image. Always return Turkish food names in clean lowercase/title form.';

const PARSER_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    foods: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description:
        'List of foods or beverages mentioned in the text or visibly present in the meal photo, in Turkish.',
    },
    timeHHMM: {
      type: Type.STRING,
      nullable: true,
      description:
        '24-hour HH:MM time if explicitly mentioned (e.g. "21:30", "08:00"), otherwise null.',
    },
    isMealPhoto: {
      type: Type.BOOLEAN,
      description:
        'True if an image was provided and food items were extracted from it.',
    },
    symptoms: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          code: {
            type: Type.STRING,
            enum: [...ALLOWED_SYMPTOM_CODES],
            description:
              'Allowed symptom code strictly matching user-described symptom.',
          },
          severity: {
            type: Type.INTEGER,
            description:
              'Estimated severity from 1 (hafif) to 5 (şiddetli). Default 3 if unspecified.',
          },
        },
        required: ['code', 'severity'],
      },
      description:
        'Explicitly mentioned reflux or throat symptoms mapped strictly to allowed enum values.',
    },
    notesSummary: {
      type: Type.STRING,
      description:
        'Short factual echo of context (e.g. "Yemek sonrası uzanma") without any advice or judgment.',
    },
  },
  required: ['foods', 'symptoms', 'notesSummary'],
};

let cachedClient: GoogleGenAI | null | undefined;
let activeParseRequests = 0;

export function getGeminiClient(): GoogleGenAI | null {
  if (cachedClient !== undefined) return cachedClient;
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    cachedClient = null;
    return null;
  }
  cachedClient = new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'reflurehber-parser' } },
  });
  return cachedClient;
}

export function isProductionEnv(): boolean {
  return process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL);
}

/**
 * Applies strict OWASP security headers to every API response (shared by Express & Vercel).
 */
export function setApiSecurityHeaders(res: { setHeader(name: string, value: string): void }): void {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
}

export function stripControlChars(input: string): string {
  return input.replace(CONTROL_CHARS_REGEX, '');
}

/**
 * Verifies actual magic bytes of a base64-encoded image header so a client
 * cannot spoof the declared MIME type with arbitrary payloads.
 */
export function hasValidImageMagicBytes(base64: string, mimeType: string): boolean {
  try {
    const headSample = base64.slice(0, 32);
    if (!BASE64_CHUNK_REGEX.test(headSample)) return false;
    const header = Buffer.from(headSample.slice(0, 24), 'base64');
    if (header.length < 12) return false;
    if (mimeType === 'image/jpeg') {
      return header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff;
    }
    if (mimeType === 'image/png') {
      return (
        header[0] === 0x89 &&
        header[1] === 0x50 &&
        header[2] === 0x4e &&
        header[3] === 0x47
      );
    }
    if (mimeType === 'image/webp') {
      return (
        header.toString('ascii', 0, 4) === 'RIFF' &&
        header.toString('ascii', 8, 12) === 'WEBP'
      );
    }
    return false;
  } catch {
    return false;
  }
}

function getConfiguredAllowedOrigins(): Set<string> {
  const origins = new Set<string>();
  const rawList = [
    process.env.APP_URL,
    process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : undefined,
    ...(process.env.ALLOWED_ORIGINS?.split(',') ?? []),
  ];
  for (const raw of rawList) {
    const trimmed = raw?.trim();
    if (!trimmed || trimmed === 'MY_APP_URL') continue;
    try {
      origins.add(new URL(trimmed).origin);
    } catch {
      // Ignore malformed env values
    }
  }
  return origins;
}

export function isAllowedOrigin(
  originHeader: string | undefined,
  hostHeader: string | undefined,
  protocol = 'https'
): boolean {
  const isProd = isProductionEnv();
  if (!originHeader) return !isProd;

  try {
    const parsedOrigin = new URL(originHeader);
    if (parsedOrigin.protocol !== 'https:' && parsedOrigin.protocol !== 'http:') {
      return false;
    }
    const origin = parsedOrigin.origin;
    if (getConfiguredAllowedOrigins().has(origin)) return true;

    const safeHost = hostHeader?.trim();
    if (safeHost && SAFE_HOST_REGEX.test(safeHost)) {
      const safeProto = protocol === 'http' ? 'http' : 'https';
      if (origin === `${safeProto}://${safeHost}` || origin === `https://${safeHost}`) {
        return true;
      }
    }
    if (!isProd && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export type CsrfValidationResult =
  | { ok: true }
  | { ok: false; status: number; code: string; error: string };

/**
 * Multi-layer OWASP CSRF + Content-Type defense:
 * 1. Exact `application/json` media type (blocks HTML form submissions).
 * 2. Custom `X-Requested-With: RefluRehber` header (forces CORS preflight; denied cross-origin).
 * 3. `Sec-Fetch-Site` check rejecting `cross-site` browser requests.
 * 4. Strict `Origin` / `Referer` allowlist (fail-closed in production).
 */
export function validateApiCsrf(params: {
  contentType: string | undefined;
  requestedWith: string | undefined;
  secFetchSite: string | undefined;
  originOrReferer: string | undefined;
  host: string | undefined;
  protocol: string;
}): CsrfValidationResult {
  const mediaType = (params.contentType ?? '').split(';')[0].trim().toLowerCase();
  if (mediaType !== 'application/json') {
    return {
      ok: false,
      status: 415,
      code: 'UNSUPPORTED_MEDIA_TYPE',
      error: 'İstek yalnızca application/json biçiminde kabul edilir.',
    };
  }

  if (params.requestedWith?.trim() !== CSRF_HEADER_VALUE) {
    return {
      ok: false,
      status: 403,
      code: 'CSRF_HEADER_REQUIRED',
      error: 'Geçersiz istemci doğrulama başlığı.',
    };
  }

  const fetchSite = params.secFetchSite?.trim().toLowerCase();
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'same-site' && fetchSite !== 'none') {
    return {
      ok: false,
      status: 403,
      code: 'FORBIDDEN_CROSS_SITE',
      error: 'Çapraz kaynaklı isteklere izin verilmez.',
    };
  }

  if (!isAllowedOrigin(params.originOrReferer, params.host, params.protocol)) {
    return {
      ok: false,
      status: 403,
      code: 'FORBIDDEN_ORIGIN',
      error: 'Bu kaynağa yalnızca uygulama içerisinden erişilebilir.',
    };
  }

  return { ok: true };
}

/**
 * Bounded sliding-window in-memory rate limiter with FIFO eviction.
 * Unlike `.clear()`, FIFO eviction prevents an attacker sending >MAX_TRACKED_KEYS
 * spoofed IPs from wiping out active rate-limit windows for other clients.
 */
const MAX_TRACKED_KEYS = 2000;
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

export function resetRateLimiterForTests(): void {
  rateBuckets.clear();
}

export function checkRateLimit(
  key: string,
  maxRequests = 20,
  windowMs = 60_000
): { allowed: true; remaining: number } | { allowed: false; retryAfterSec: number } {
  const now = Date.now();
  const safeKey = key.slice(0, 160);

  if (rateBuckets.size >= MAX_TRACKED_KEYS) {
    // Pass 1: evict expired entries
    for (const [k, v] of rateBuckets) {
      if (now >= v.resetAt) rateBuckets.delete(k);
    }
    // Pass 2: if still full, evict oldest 25% (FIFO via Map insertion order)
    if (rateBuckets.size >= MAX_TRACKED_KEYS) {
      let toDelete = Math.ceil(MAX_TRACKED_KEYS * 0.25);
      for (const k of rateBuckets.keys()) {
        rateBuckets.delete(k);
        toDelete -= 1;
        if (toDelete <= 0) break;
      }
    }
  }

  const current = rateBuckets.get(safeKey);
  if (!current || now >= current.resetAt) {
    rateBuckets.delete(safeKey);
    rateBuckets.set(safeKey, { count: 1, resetAt: now + windowMs });
    return { allowed: true, remaining: Math.max(0, maxRequests - 1) };
  }

  if (current.count >= maxRequests) {
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil((current.resetAt - now) / 1000)),
    };
  }

  current.count += 1;
  return { allowed: true, remaining: Math.max(0, maxRequests - current.count) };
}

function sanitizeParsedOutput(parsed: Record<string, unknown>) {
  const safeFoods: string[] = Array.isArray(parsed.foods)
    ? parsed.foods
        .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
        .map((item) => stripControlChars(item).trim().slice(0, 80))
        .filter((item) => item.length > 0)
        .slice(0, 15)
    : [];

  const safeSymptoms = Array.isArray(parsed.symptoms)
    ? parsed.symptoms
        .filter(
          (s): s is { code: string; severity: number } =>
            typeof s === 'object' &&
            s !== null &&
            typeof (s as { code?: unknown }).code === 'string' &&
            ALLOWED_SYMPTOM_SET.has((s as { code: string }).code)
        )
        .map((s) => ({
          code: s.code,
          severity: Math.min(5, Math.max(1, Math.round(Number(s.severity) || 3))),
        }))
        .slice(0, 10)
    : [];

  const safeTime =
    typeof parsed.timeHHMM === 'string' && HHMM_REGEX.test(parsed.timeHHMM)
      ? parsed.timeHHMM
      : null;

  return {
    source: 'gemini' as const,
    foods: safeFoods,
    timeHHMM: safeTime,
    symptoms: safeSymptoms,
    notesSummary:
      typeof parsed.notesSummary === 'string'
        ? stripControlChars(parsed.notesSummary).trim().slice(0, 200)
        : '',
  };
}

export interface ParseLogResult {
  status: number;
  body: Record<string, unknown>;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Pure request processor shared by local Express (`server.ts`) and
 * Vercel Serverless Function (`api/parse-log.ts`).
 */
export async function executeParseLog(rawBody: unknown): Promise<ParseLogResult> {
  let body: Record<string, unknown>;
  try {
    if (typeof rawBody === 'string') {
      if (rawBody.length > MAX_RAW_BODY_LENGTH) {
        return {
          status: 413,
          body: { code: 'PAYLOAD_TOO_LARGE', error: 'İstek boyutu izin verilen sınırı aşıyor.' },
        };
      }
      const parsed: unknown = JSON.parse(rawBody);
      if (!isPlainRecord(parsed)) {
        return {
          status: 400,
          body: { code: 'INVALID_BODY', error: 'Geçersiz JSON istek gövdesi.' },
        };
      }
      body = parsed;
    } else if (rawBody === undefined || rawBody === null) {
      body = {};
    } else if (isPlainRecord(rawBody)) {
      body = rawBody;
    } else {
      return {
        status: 400,
        body: { code: 'INVALID_BODY', error: 'Geçersiz istek gövdesi.' },
      };
    }
  } catch {
    return {
      status: 400,
      body: { code: 'INVALID_JSON', error: 'İstek gövdesi geçerli JSON biçiminde değil.' },
    };
  }

  // Guard against prototype pollution keys
  if (
    Object.prototype.hasOwnProperty.call(body, '__proto__') ||
    Object.prototype.hasOwnProperty.call(body, 'constructor') ||
    Object.prototype.hasOwnProperty.call(body, 'prototype')
  ) {
    return {
      status: 400,
      body: { code: 'INVALID_BODY', error: 'Geçersiz istek gövdesi.' },
    };
  }

  const { text, imageBase64, imageMimeType } = body;
  const cleanText =
    typeof text === 'string' ? stripControlChars(text).trim().slice(0, MAX_TEXT_LENGTH) : '';
  const hasImage = typeof imageBase64 === 'string' && imageBase64.length > 0;

  if (!cleanText && !hasImage) {
    return {
      status: 400,
      body: { error: 'Lütfen bir metin yazın veya öğün fotoğrafı ekleyin.' },
    };
  }

  if (hasImage) {
    if (typeof imageMimeType !== 'string' || !ALLOWED_IMAGE_MIMES.has(imageMimeType)) {
      return {
        status: 400,
        body: {
          error: 'Desteklenmeyen görsel formatı. JPEG, PNG veya WebP kullanın.',
        },
      };
    }
    if (imageBase64.length > MAX_BASE64_LENGTH) {
      return {
        status: 400,
        body: {
          error: 'Fotoğraf boyutu çok büyük. Lütfen 4 MB altında bir görsel seçin.',
        },
      };
    }
    if (!hasValidImageMagicBytes(imageBase64, imageMimeType)) {
      return {
        status: 400,
        body: { error: 'Görsel içeriği seçilen dosya biçimiyle eşleşmiyor.' },
      };
    }
  }

  const ai = getGeminiClient();
  if (!ai) {
    return {
      status: 503,
      body: {
        code: 'GEMINI_NOT_CONFIGURED',
        error:
          'Yapay zeka ayrıştırıcı anahtarı yapılandırılmamış; çevrimdışı yerel ayrıştırıcı kullanılabilir.',
      },
    };
  }

  if (activeParseRequests >= MAX_CONCURRENT_PARSE) {
    return {
      status: 503,
      body: {
        code: 'SERVICE_BUSY',
        error: 'Ayrıştırma servisi şu an yoğun. Lütfen birkaç saniye sonra tekrar deneyin.',
      },
    };
  }

  activeParseRequests += 1;
  let timeoutId: ReturnType<typeof setTimeout> | undefined;

  try {
    const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> =
      [];
    if (hasImage) {
      parts.push({
        inlineData: {
          mimeType: imageMimeType as string,
          data: imageBase64 as string,
        },
      });
    }
    parts.push({
      text: cleanText
        ? `Kullanıcı kaydı: "${cleanText}"\nSadece geçen besinleri, saati ve izin verilen listedeki belirtileri çıkar.`
        : 'Fotoğrafta açıkça görünen besin ve içecekleri Türkçe olarak listele. Hiçbir tıbbi yorum veya öneri yapma.',
    });

    const timeoutPromise = new Promise<never>((_, reject) => {
      timeoutId = setTimeout(() => reject(new Error('timeout')), GEMINI_TIMEOUT_MS);
    });

    const response = await Promise.race([
      ai.models.generateContent({
        model: 'gemini-2.5-flash',
        contents: { parts },
        config: {
          systemInstruction: PARSER_SYSTEM_INSTRUCTION,
          responseMimeType: 'application/json',
          responseSchema: PARSER_RESPONSE_SCHEMA,
        },
      }),
      timeoutPromise,
    ]);

    const rawText = (response.text ?? '{}').trim();
    const parsed: unknown = JSON.parse(rawText);
    if (!isPlainRecord(parsed)) {
      return {
        status: 502,
        body: {
          code: 'GEMINI_UPSTREAM_ERROR',
          error: 'Ayrıştırma servisi beklenen biçimde yanıt vermedi.',
        },
      };
    }
    return { status: 200, body: sanitizeParsedOutput(parsed) };
  } catch (err) {
    if (!isProductionEnv()) {
      console.error('[parse-log] error:', err instanceof Error ? err.message : err);
    }
    const isTimeout = err instanceof Error && err.message === 'timeout';
    return {
      status: isTimeout ? 504 : 502,
      body: {
        code: isTimeout ? 'GEMINI_TIMEOUT' : 'GEMINI_UPSTREAM_ERROR',
        error: isTimeout
          ? 'Ayrıştırma servisi zaman aşımına uğradı.'
          : 'Ayrıştırma servisi şu an yanıt vermedi.',
      },
    };
  } finally {
    if (timeoutId !== undefined) clearTimeout(timeoutId);
    activeParseRequests = Math.max(0, activeParseRequests - 1);
  }
}
