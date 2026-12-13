import crypto from 'node:crypto';

const FIREBASE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
const CERT_FETCH_TIMEOUT_MS = 5_000;
const MAX_TOKEN_LENGTH = 8_192;
const CLOCK_SKEW_SECONDS = 60;
const SAFE_UID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

interface CertCache {
  certs: Record<string, string>;
  expiresAt: number;
}

let certCache: CertCache | null = null;
let inFlightCertFetch: Promise<Record<string, string>> | null = null;

export type FirebaseTokenVerificationResult =
  | {
      ok: true;
      uid: string;
      emailVerified: boolean;
    }
  | {
      ok: false;
      status: number;
      code:
        | 'AUTH_NOT_CONFIGURED'
        | 'MISSING_TOKEN'
        | 'INVALID_TOKEN'
        | 'TOKEN_EXPIRED'
        | 'EMAIL_NOT_VERIFIED'
        | 'AUTH_UNAVAILABLE';
      error: string;
    };

export function getFirebaseProjectId(): string | null {
  const raw =
    process.env.FIREBASE_PROJECT_ID?.trim() ||
    process.env.VITE_FIREBASE_PROJECT_ID?.trim();
  if (!raw || raw === 'demo-unconfigured') return null;
  // Project IDs only contain lowercase letters, digits and hyphens
  if (!/^[a-z0-9-]{4,64}$/.test(raw)) return null;
  return raw;
}

function parseMaxAgeSeconds(cacheControl: string | null): number {
  if (!cacheControl) return 3600;
  const match = /max-age=(\d+)/i.exec(cacheControl);
  if (!match) return 3600;
  const parsed = Number(match[1]);
  return Number.isFinite(parsed) && parsed >= 60 ? Math.min(parsed, 86_400) : 3600;
}

async function fetchFirebaseCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && certCache && now < certCache.expiresAt) {
    return certCache.certs;
  }

  if (!forceRefresh && inFlightCertFetch) {
    return inFlightCertFetch;
  }

  const task = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), CERT_FETCH_TIMEOUT_MS);
    try {
      const response = await fetch(FIREBASE_CERTS_URL, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new Error(`cert_http_${response.status}`);
      }
      const data = (await response.json()) as unknown;
      if (!data || typeof data !== 'object' || Array.isArray(data)) {
        throw new Error('cert_invalid_payload');
      }
      const certs: Record<string, string> = {};
      for (const [kid, pem] of Object.entries(data as Record<string, unknown>)) {
        if (
          typeof kid === 'string' &&
          kid.length > 0 &&
          kid.length <= 128 &&
          typeof pem === 'string' &&
          pem.includes('BEGIN CERTIFICATE')
        ) {
          certs[kid] = pem;
        }
      }
      const maxAgeSec = parseMaxAgeSeconds(response.headers.get('cache-control'));
      certCache = {
        certs,
        expiresAt: Date.now() + maxAgeSec * 1000,
      };
      return certs;
    } finally {
      clearTimeout(timer);
      inFlightCertFetch = null;
    }
  })();

  inFlightCertFetch = task;
  return task;
}

function decodeBase64UrlJson(segment: string): Record<string, unknown> | null {
  if (!/^[A-Za-z0-9_-]+$/.test(segment)) return null;
  try {
    const raw = Buffer.from(segment, 'base64url').toString('utf8');
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function extractBearerToken(authHeader: string | undefined): string | null {
  if (!authHeader || typeof authHeader !== 'string') return null;
  if (authHeader.length > MAX_TOKEN_LENGTH + 16) return null;
  const match = /^Bearer\s+([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/.exec(
    authHeader.trim()
  );
  if (!match) return null;
  const token = match[1];
  return token.length <= MAX_TOKEN_LENGTH ? token : null;
}

/**
 * Cryptographically verifies a Firebase Auth ID Token (RS256) against Google's
 * official X.509 public certificates following Firebase's third-party verification spec:
 * https://firebase.google.com/docs/auth/admin/verify-id-tokens#verify_id_tokens_using_a_third-party_jwt_library
 *
 * Requires no service-account private keys — only `FIREBASE_PROJECT_ID` / `VITE_FIREBASE_PROJECT_ID`.
 */
export async function verifyFirebaseIdToken(
  authHeader: string | undefined,
  options?: {
    requireVerifiedEmail?: boolean;
    certsOverride?: Record<string, string>;
    projectIdOverride?: string;
    nowSecOverride?: number;
  }
): Promise<FirebaseTokenVerificationResult> {
  const projectId = options?.projectIdOverride ?? getFirebaseProjectId();
  if (!projectId) {
    return {
      ok: false,
      status: 503,
      code: 'AUTH_NOT_CONFIGURED',
      error: 'Kimlik doğrulama yapılandırması tamamlanmamış.',
    };
  }

  const token = extractBearerToken(authHeader);
  if (!token) {
    return {
      ok: false,
      status: 401,
      code: 'MISSING_TOKEN',
      error: 'Bu işlem için doğrulanmış kullanıcı oturumu gereklidir.',
    };
  }

  const parts = token.split('.');
  if (parts.length !== 3) {
    return {
      ok: false,
      status: 401,
      code: 'INVALID_TOKEN',
      error: 'Geçersiz kimlik doğrulama belirteci.',
    };
  }

  const [headerB64, payloadB64, signatureB64] = parts;
  const header = decodeBase64UrlJson(headerB64);
  const payload = decodeBase64UrlJson(payloadB64);
  if (!header || !payload) {
    return {
      ok: false,
      status: 401,
      code: 'INVALID_TOKEN',
      error: 'Geçersiz kimlik doğrulama belirteci.',
    };
  }

  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
    return {
      ok: false,
      status: 401,
      code: 'INVALID_TOKEN',
      error: 'Desteklenmeyen veya geçersiz oturum belirteci.',
    };
  }

  const nowSec = options?.nowSecOverride ?? Math.floor(Date.now() / 1000);
  const exp = typeof payload.exp === 'number' ? payload.exp : 0;
  const iat = typeof payload.iat === 'number' ? payload.iat : 0;
  const authTime = typeof payload.auth_time === 'number' ? payload.auth_time : 0;
  const aud = payload.aud;
  const iss = payload.iss;
  const sub = payload.sub;

  if (exp <= nowSec - CLOCK_SKEW_SECONDS) {
    return {
      ok: false,
      status: 401,
      code: 'TOKEN_EXPIRED',
      error: 'Oturum süresi doldu. Lütfen tekrar giriş yapın.',
    };
  }

  if (
    iat <= 0 ||
    iat > nowSec + CLOCK_SKEW_SECONDS ||
    authTime <= 0 ||
    authTime > nowSec + CLOCK_SKEW_SECONDS ||
    aud !== projectId ||
    iss !== `https://securetoken.google.com/${projectId}` ||
    typeof sub !== 'string' ||
    !SAFE_UID_REGEX.test(sub)
  ) {
    return {
      ok: false,
      status: 401,
      code: 'INVALID_TOKEN',
      error: 'Oturum doğrulaması geçersiz.',
    };
  }

  let certPem: string | undefined;
  try {
    if (options?.certsOverride) {
      certPem = options.certsOverride[header.kid];
    } else {
      let certs = await fetchFirebaseCerts(false);
      certPem = certs[header.kid];
      // Handle Google public key rotation seamlessly with one forced refresh
      if (!certPem) {
        certs = await fetchFirebaseCerts(true);
        certPem = certs[header.kid];
      }
    }
  } catch {
    return {
      ok: false,
      status: 503,
      code: 'AUTH_UNAVAILABLE',
      error: 'Oturum doğrulama servisine şu an ulaşılamıyor.',
    };
  }

  if (!certPem) {
    return {
      ok: false,
      status: 401,
      code: 'INVALID_TOKEN',
      error: 'Oturum imzası doğrulanamadı.',
    };
  }

  let signatureValid = false;
  try {
    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${headerB64}.${payloadB64}`);
    verifier.end();
    signatureValid = verifier.verify(certPem, Buffer.from(signatureB64, 'base64url'));
  } catch {
    signatureValid = false;
  }

  if (!signatureValid) {
    return {
      ok: false,
      status: 401,
      code: 'INVALID_TOKEN',
      error: 'Oturum imzası geçersiz.',
    };
  }

  const emailVerified = payload.email_verified === true;
  const requireVerified = options?.requireVerifiedEmail ?? true;
  if (requireVerified && !emailVerified) {
    return {
      ok: false,
      status: 403,
      code: 'EMAIL_NOT_VERIFIED',
      error: 'Bu özelliği kullanmak için e-posta adresinizi doğrulamanız gerekir.',
    };
  }

  return {
    ok: true,
    uid: sub,
    emailVerified,
  };
}
