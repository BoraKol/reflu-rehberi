import { verifyFirebaseIdToken } from './_firebaseAuth.js';
import {
  checkRateLimit,
  executeParseLog,
  setApiSecurityHeaders,
  validateApiCsrf,
} from './_parseLogCore.js';

interface VercelRequestLike {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
  socket?: { remoteAddress?: string };
}

interface VercelResponseLike {
  setHeader(name: string, value: string): void;
  status(code: number): VercelResponseLike;
  json(payload: unknown): void;
}

function getHeader(
  headers: Record<string, string | string[] | undefined>,
  name: string
): string | undefined {
  const val = headers[name.toLowerCase()] ?? headers[name];
  return Array.isArray(val) ? val[0] : val;
}

export default async function handler(
  req: VercelRequestLike,
  res: VercelResponseLike
) {
  setApiSecurityHeaders(res);

  // Explicitly deny cross-origin CORS preflight (same-origin only API)
  if (req.method === 'OPTIONS') {
    return res.status(403).json({
      code: 'CORS_FORBIDDEN',
      error: 'Çapraz kaynaklı isteklere izin verilmez.',
    });
  }

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Yalnızca POST isteği desteklenir.' });
  }

  // 1. Multi-layer CSRF + Content-Type validation
  const csrf = validateApiCsrf({
    contentType: getHeader(req.headers, 'content-type'),
    requestedWith: getHeader(req.headers, 'x-requested-with'),
    secFetchSite: getHeader(req.headers, 'sec-fetch-site'),
    originOrReferer: getHeader(req.headers, 'origin') ?? getHeader(req.headers, 'referer'),
    host: getHeader(req.headers, 'x-forwarded-host') ?? getHeader(req.headers, 'host'),
    protocol: getHeader(req.headers, 'x-forwarded-proto') ?? 'https',
  });
  if (!csrf.ok) {
    return res.status(csrf.status).json({ code: csrf.code, error: csrf.error });
  }

  // 2. Per-IP rate limit (runs before crypto verification to mitigate DoS)
  const forwarded = getHeader(req.headers, 'x-forwarded-for');
  const clientIp =
    forwarded?.split(',')[0]?.trim() || req.socket?.remoteAddress || 'unknown';
  const ipRate = checkRateLimit(`parse:ip:${clientIp}`, 20, 60_000);
  if (!ipRate.allowed) {
    res.setHeader('Retry-After', String(ipRate.retryAfterSec));
    return res.status(429).json({
      code: 'RATE_LIMITED',
      error: 'Çok fazla ayrıştırma isteği gönderildi. Lütfen kısa süre sonra tekrar deneyin.',
    });
  }

  // 3. Cryptographic Firebase Auth ID Token verification (blocks unauthenticated open-endpoint abuse)
  const authResult = await verifyFirebaseIdToken(getHeader(req.headers, 'authorization'), {
    requireVerifiedEmail: true,
  });
  if (!authResult.ok) {
    return res.status(authResult.status).json({
      code: authResult.code,
      error: authResult.error,
    });
  }

  // 4. Per-UID rate limit (prevents authenticated quota draining across rotating IPs)
  const uidRate = checkRateLimit(`parse:uid:${authResult.uid}`, 15, 60_000);
  if (!uidRate.allowed) {
    res.setHeader('Retry-After', String(uidRate.retryAfterSec));
    return res.status(429).json({
      code: 'RATE_LIMITED',
      error: 'Hesabınız için kısa süreli istek sınırına ulaşıldı. Lütfen biraz sonra tekrar deneyin.',
    });
  }

  const result = await executeParseLog(req.body);
  return res.status(result.status).json(result.body);
}
