import { checkRateLimit, setApiSecurityHeaders } from './_parseLogCore.js';

interface VercelRequestLike {
  method?: string;
  headers?: Record<string, string | string[] | undefined>;
  socket?: { remoteAddress?: string };
}

interface VercelResponseLike {
  setHeader(name: string, value: string): void;
  status(code: number): VercelResponseLike;
  json(payload: unknown): void;
}

export default function handler(req: VercelRequestLike, res: VercelResponseLike) {
  setApiSecurityHeaders(res);

  if (req.method && req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  const rawFwd = req.headers?.['x-forwarded-for'];
  const forwarded = Array.isArray(rawFwd) ? rawFwd[0] : rawFwd;
  const clientIp =
    forwarded?.split(',')[0]?.trim() || req.socket?.remoteAddress || 'unknown';
  const rate = checkRateLimit(`health:ip:${clientIp}`, 60, 60_000);
  if (!rate.allowed) {
    res.setHeader('Retry-After', String(rate.retryAfterSec));
    return res.status(429).json({ code: 'RATE_LIMITED', error: 'Too Many Requests' });
  }

  // Minimal response: never disclose internal provider/secret configuration publicly
  return res.status(200).json({ ok: true });
}
