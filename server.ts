import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { verifyFirebaseIdToken } from './api/_firebaseAuth.js';
import {
  checkRateLimit,
  executeParseLog,
  isProductionEnv,
  setApiSecurityHeaders,
  validateApiCsrf,
} from './api/_parseLogCore.js';

dotenv.config({ path: '.env.local' });
dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const IS_PROD = isProductionEnv();

function buildContentSecurityPolicy(isProd: boolean, upgradeInsecure: boolean): string {
  const scriptSrc = isProd
    ? "'self' https://apis.google.com"
    : "'self' 'unsafe-inline' https://apis.google.com";
  const connectSrc = isProd
    ? "'self' https://*.googleapis.com https://*.firebaseio.com https://*.firebaseapp.com wss://*.firebaseio.com https://firestore.googleapis.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://world.openfoodfacts.org https://tr.openfoodfacts.org"
    : "'self' ws: wss: http://localhost:* http://127.0.0.1:* https://*.googleapis.com https://*.firebaseio.com https://*.firebaseapp.com https://firestore.googleapis.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://world.openfoodfacts.org https://tr.openfoodfacts.org";

  const directives = [
    "default-src 'self'",
    `script-src ${scriptSrc}`,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    "img-src 'self' blob: data: https://*.openfoodfacts.org https://*.googleusercontent.com",
    `connect-src ${connectSrc}`,
    "frame-src 'self' https://*.firebaseapp.com https://accounts.google.com",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ];

  if (upgradeInsecure) {
    directives.push('upgrade-insecure-requests');
  }
  return directives.join('; ');
}

const CSP_HEADER_HTTP = buildContentSecurityPolicy(IS_PROD, false);
const CSP_HEADER_HTTPS = buildContentSecurityPolicy(IS_PROD, true);

function securityHeaders(req: Request, res: Response, next: NextFunction) {
  const isHttps =
    req.secure ||
    (req.get('x-forwarded-proto') ?? '').split(',')[0].trim().toLowerCase() === 'https';
  res.setHeader('Content-Security-Policy', IS_PROD && isHttps ? CSP_HEADER_HTTPS : CSP_HEADER_HTTP);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader(
    'Permissions-Policy',
    'camera=(self), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()'
  );
  // Allow Google OAuth popup window.closed communication
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
  res.setHeader('X-DNS-Prefetch-Control', 'off');
  if (IS_PROD) {
    res.setHeader(
      'Strict-Transport-Security',
      'max-age=63072000; includeSubDomains; preload'
    );
  }
  next();
}

function enforceParseLogCsrf(req: Request, res: Response, next: NextFunction) {
  const csrf = validateApiCsrf({
    contentType: req.get('content-type'),
    requestedWith: req.get('x-requested-with'),
    secFetchSite: req.get('sec-fetch-site'),
    originOrReferer: req.get('origin') ?? req.get('referer'),
    host: req.get('host'),
    protocol: req.protocol || 'http',
  });
  if (!csrf.ok) {
    return res.status(csrf.status).json({ code: csrf.code, error: csrf.error });
  }
  return next();
}

function parseLogIpRateLimiter(req: Request, res: Response, next: NextFunction) {
  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  const rate = checkRateLimit(`parse:ip:${ip}`, 20, 60_000);
  if (!rate.allowed) {
    res.setHeader('Retry-After', String(rate.retryAfterSec));
    return res.status(429).json({
      code: 'RATE_LIMITED',
      error: 'Çok fazla ayrıştırma isteği gönderildi. Lütfen kısa süre sonra tekrar deneyin.',
    });
  }
  return next();
}

async function requireVerifiedFirebaseUser(
  req: Request,
  res: Response,
  next: NextFunction
) {
  const authResult = await verifyFirebaseIdToken(req.get('authorization'), {
    requireVerifiedEmail: true,
  });
  if (!authResult.ok) {
    return res.status(authResult.status).json({
      code: authResult.code,
      error: authResult.error,
    });
  }

  const uidRate = checkRateLimit(`parse:uid:${authResult.uid}`, 15, 60_000);
  if (!uidRate.allowed) {
    res.setHeader('Retry-After', String(uidRate.retryAfterSec));
    return res.status(429).json({
      code: 'RATE_LIMITED',
      error: 'Hesabınız için kısa süreli istek sınırına ulaşıldı. Lütfen biraz sonra tekrar deneyin.',
    });
  }

  return next();
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(securityHeaders);
  app.use(express.json({ limit: '6mb', strict: true }));

  app.get('/api/health', (req, res) => {
    setApiSecurityHeaders(res);
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const rate = checkRateLimit(`health:ip:${ip}`, 60, 60_000);
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      return res.status(429).json({ code: 'RATE_LIMITED', error: 'Too Many Requests' });
    }
    return res.json({ ok: true });
  });

  app.options('/api/*', (_req, res) => {
    setApiSecurityHeaders(res);
    return res.status(403).json({
      code: 'CORS_FORBIDDEN',
      error: 'Çapraz kaynaklı isteklere izin verilmez.',
    });
  });

  app.all('/api/health', (_req, res) => {
    setApiSecurityHeaders(res);
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method Not Allowed' });
  });

  app.post(
    '/api/parse-log',
    (_req, res, next) => {
      setApiSecurityHeaders(res);
      next();
    },
    enforceParseLogCsrf,
    parseLogIpRateLimiter,
    requireVerifiedFirebaseUser,
    async (req, res) => {
      const result = await executeParseLog(req.body);
      return res.status(result.status).json(result.body);
    }
  );

  app.all('/api/parse-log', (_req, res) => {
    setApiSecurityHeaders(res);
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Yalnızca POST isteği desteklenir.' });
  });

  // Never fall through unknown /api/* paths to SPA index.html
  app.all('/api/*', (_req, res) => {
    setApiSecurityHeaders(res);
    return res.status(404).json({
      code: 'NOT_FOUND',
      error: 'İstenen API uç noktası bulunamadı.',
    });
  });

  // Hardened JSON/payload error handler (prevents HTML error pages or stack trace disclosure)
  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) return next(err);
    setApiSecurityHeaders(res);
    const status =
      typeof err === 'object' && err !== null && 'status' in err
        ? Number((err as { status?: unknown }).status)
        : 500;
    const type =
      typeof err === 'object' && err !== null && 'type' in err
        ? String((err as { type?: unknown }).type)
        : '';

    if (type === 'entity.too.large' || status === 413) {
      return res.status(413).json({
        code: 'PAYLOAD_TOO_LARGE',
        error: 'İstek boyutu izin verilen sınırı aşıyor.',
      });
    }
    if (type === 'entity.parse.failed' || status === 400) {
      return res.status(400).json({
        code: 'INVALID_JSON',
        error: 'Geçersiz JSON istek gövdesi.',
      });
    }
    if (req.path.startsWith('/api/')) {
      return res.status(500).json({
        code: 'INTERNAL_ERROR',
        error: 'Sunucu hatası oluştu.',
      });
    }
    return res.status(500).send('Sunucu hatası oluştu.');
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(
      express.static(distPath, {
        setHeaders(res, filePath) {
          if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          } else if (filePath.endsWith('.html')) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      })
    );
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT) || 3000;
  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`ReflüRehber sunucusu http://0.0.0.0:${PORT} adresinde çalışıyor`);
  });

  const shutdown = () => {
    server.close(() => process.exit(0));
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}

startServer();
