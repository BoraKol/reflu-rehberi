import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { verifyFirebaseIdToken } from '../../api/_firebaseAuth.js';
import {
  checkRateLimit,
  CSRF_HEADER_VALUE,
  executeParseLog,
  hasValidImageMagicBytes,
  resetRateLimiterForTests,
  stripControlChars,
  validateApiCsrf,
} from '../../api/_parseLogCore.js';
import {
  computeDashboardBundle,
  computeDetectiveBundle,
  computeDoctorReportBundle,
  computeOfflineParsedEntry,
} from './reportEngine.js';
import { createDemoLogs } from '../data/demoData.js';
import { sanitizeOffImageUrl } from '../services/openFoodFacts.js';

function signMockJwt(
  privateKey: crypto.KeyObject,
  header: Record<string, unknown>,
  payload: Record<string, unknown>
): string {
  const h = Buffer.from(JSON.stringify(header)).toString('base64url');
  const p = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${h}.${p}`);
  signer.end();
  const sig = signer.sign(privateKey).toString('base64url');
  return `${h}.${p}.${sig}`;
}

test('OWASP Auth: verifyFirebaseIdToken verifies RS256 signature, claims, expiry, and email verification', async () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
  });
  const pubPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const projectId = 'reflurehber-test';
  const nowSec = 1_800_000_000;
  const certs = { 'test-kid-1': pubPem };

  // 1. Valid verified token passes
  const validToken = signMockJwt(
    privateKey,
    { alg: 'RS256', kid: 'test-kid-1', typ: 'JWT' },
    {
      aud: projectId,
      iss: `https://securetoken.google.com/${projectId}`,
      sub: 'user_abc_123',
      iat: nowSec - 30,
      auth_time: nowSec - 60,
      exp: nowSec + 3600,
      email_verified: true,
    }
  );
  const ok = await verifyFirebaseIdToken(`Bearer ${validToken}`, {
    certsOverride: certs,
    projectIdOverride: projectId,
    nowSecOverride: nowSec,
  });
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.uid, 'user_abc_123');
    assert.equal(ok.emailVerified, true);
  }

  // 2. Missing token -> 401
  const missing = await verifyFirebaseIdToken(undefined, {
    certsOverride: certs,
    projectIdOverride: projectId,
    nowSecOverride: nowSec,
  });
  assert.equal(missing.ok, false);
  if (!missing.ok) assert.equal(missing.status, 401);

  // 3. Tampered payload -> 401 INVALID_TOKEN
  const tamperedParts = validToken.split('.');
  const fakePayload = Buffer.from(
    JSON.stringify({
      aud: projectId,
      iss: `https://securetoken.google.com/${projectId}`,
      sub: 'victim_uid',
      iat: nowSec - 30,
      auth_time: nowSec - 60,
      exp: nowSec + 3600,
      email_verified: true,
    })
  ).toString('base64url');
  const tampered = await verifyFirebaseIdToken(
    `Bearer ${tamperedParts[0]}.${fakePayload}.${tamperedParts[2]}`,
    { certsOverride: certs, projectIdOverride: projectId, nowSecOverride: nowSec }
  );
  assert.equal(tampered.ok, false);
  if (!tampered.ok) assert.equal(tampered.status, 401);

  // 4. Expired token -> 401 TOKEN_EXPIRED
  const expiredToken = signMockJwt(
    privateKey,
    { alg: 'RS256', kid: 'test-kid-1' },
    {
      aud: projectId,
      iss: `https://securetoken.google.com/${projectId}`,
      sub: 'user_abc_123',
      iat: nowSec - 7200,
      auth_time: nowSec - 7200,
      exp: nowSec - 300,
      email_verified: true,
    }
  );
  const expired = await verifyFirebaseIdToken(`Bearer ${expiredToken}`, {
    certsOverride: certs,
    projectIdOverride: projectId,
    nowSecOverride: nowSec,
  });
  assert.equal(expired.ok, false);
  if (!expired.ok) {
    assert.equal(expired.status, 401);
    assert.equal(expired.code, 'TOKEN_EXPIRED');
  }

  // 5. Unverified email -> 403 EMAIL_NOT_VERIFIED
  const unverifiedToken = signMockJwt(
    privateKey,
    { alg: 'RS256', kid: 'test-kid-1' },
    {
      aud: projectId,
      iss: `https://securetoken.google.com/${projectId}`,
      sub: 'user_abc_123',
      iat: nowSec - 30,
      auth_time: nowSec - 60,
      exp: nowSec + 3600,
      email_verified: false,
    }
  );
  const unverified = await verifyFirebaseIdToken(`Bearer ${unverifiedToken}`, {
    certsOverride: certs,
    projectIdOverride: projectId,
    nowSecOverride: nowSec,
  });
  assert.equal(unverified.ok, false);
  if (!unverified.ok) {
    assert.equal(unverified.status, 403);
    assert.equal(unverified.code, 'EMAIL_NOT_VERIFIED');
  }

  // 6. Algorithm confusion (alg: none) -> 401
  const noneAlg = signMockJwt(
    privateKey,
    { alg: 'none', kid: 'test-kid-1' },
    {
      aud: projectId,
      iss: `https://securetoken.google.com/${projectId}`,
      sub: 'user_abc_123',
      iat: nowSec - 30,
      auth_time: nowSec - 60,
      exp: nowSec + 3600,
      email_verified: true,
    }
  );
  const algRes = await verifyFirebaseIdToken(`Bearer ${noneAlg}`, {
    certsOverride: certs,
    projectIdOverride: projectId,
    nowSecOverride: nowSec,
  });
  assert.equal(algRes.ok, false);
  if (!algRes.ok) assert.equal(algRes.status, 401);
});

test('OWASP CSRF: validateApiCsrf blocks missing headers, wrong content-type, and cross-site requests', () => {
  // Valid same-origin JSON + CSRF header
  const valid = validateApiCsrf({
    contentType: 'application/json; charset=utf-8',
    requestedWith: CSRF_HEADER_VALUE,
    secFetchSite: 'same-origin',
    originOrReferer: 'https://reflu-rehberi-nu.vercel.app',
    host: 'reflu-rehberi-nu.vercel.app',
    protocol: 'https',
  });
  assert.equal(valid.ok, true);

  // Wrong Content-Type -> 415
  const badCt = validateApiCsrf({
    contentType: 'text/plain',
    requestedWith: CSRF_HEADER_VALUE,
    secFetchSite: 'same-origin',
    originOrReferer: 'https://reflu-rehberi-nu.vercel.app',
    host: 'reflu-rehberi-nu.vercel.app',
    protocol: 'https',
  });
  assert.equal(badCt.ok, false);
  if (!badCt.ok) assert.equal(badCt.status, 415);

  // Missing X-Requested-With -> 403
  const missingCsrf = validateApiCsrf({
    contentType: 'application/json',
    requestedWith: undefined,
    secFetchSite: 'same-origin',
    originOrReferer: 'https://reflu-rehberi-nu.vercel.app',
    host: 'reflu-rehberi-nu.vercel.app',
    protocol: 'https',
  });
  assert.equal(missingCsrf.ok, false);
  if (!missingCsrf.ok) assert.equal(missingCsrf.status, 403);

  // Cross-site Sec-Fetch-Site -> 403
  const crossSite = validateApiCsrf({
    contentType: 'application/json',
    requestedWith: CSRF_HEADER_VALUE,
    secFetchSite: 'cross-site',
    originOrReferer: 'https://reflu-rehberi-nu.vercel.app',
    host: 'reflu-rehberi-nu.vercel.app',
    protocol: 'https',
  });
  assert.equal(crossSite.ok, false);
  if (!crossSite.ok) assert.equal(crossSite.status, 403);

  // Evil origin -> 403
  const badOrigin = validateApiCsrf({
    contentType: 'application/json',
    requestedWith: CSRF_HEADER_VALUE,
    secFetchSite: 'same-origin',
    originOrReferer: 'https://evil-attacker.example',
    host: 'reflu-rehberi-nu.vercel.app',
    protocol: 'https',
  });
  assert.equal(badOrigin.ok, false);
  if (!badOrigin.ok) assert.equal(badOrigin.status, 403);
});

test('OWASP DoS & Input Validation: rate limiter, prototype pollution, magic bytes, and URL guards', async () => {
  resetRateLimiterForTests();
  for (let i = 0; i < 3; i++) {
    assert.equal(checkRateLimit('test:ip:1', 3, 60_000).allowed, true);
  }
  const blocked = checkRateLimit('test:ip:1', 3, 60_000);
  assert.equal(blocked.allowed, false);

  // Prototype pollution payload rejected with 400
  const protoRes = await executeParseLog('{"__proto__":{"polluted":true},"text":"test"}');
  assert.equal(protoRes.status, 400);

  // Spoofed JPEG rejected
  assert.equal(
    hasValidImageMagicBytes(Buffer.from('<script>alert(1)</script>').toString('base64'), 'image/jpeg'),
    false
  );

  // Control characters stripped
  assert.equal(stripControlChars('merhaba\u0000\u0007 dünya'), 'merhaba dünya');

  // OpenFoodFacts image URL guard blocks spoofed suffix domains & javascript:
  assert.equal(
    sanitizeOffImageUrl('https://images.openfoodfacts.org/images/products/123.jpg'),
    'https://images.openfoodfacts.org/images/products/123.jpg'
  );
  assert.equal(sanitizeOffImageUrl('https://evil-openfoodfacts.org/x.jpg'), null);
  assert.equal(sanitizeOffImageUrl('javascript:alert(1)'), null);
  assert.equal(sanitizeOffImageUrl('http://images.openfoodfacts.org/x.jpg'), null);
});

test('Off-thread analytics engine bundles produce consistent detective, report, dashboard, and parser results', () => {
  const logs = createDemoLogs();
  const detective = computeDetectiveBundle(logs, 30);
  assert.ok(detective.observedPatterns.length >= 1);
  assert.equal(detective.dailyTrends.length, 30);

  const report = computeDoctorReportBundle(logs);
  assert.ok(report.symptomBreakdown.length >= 1);
  assert.ok(report.dateRangeLabel.includes('—'));

  const dashboard = computeDashboardBundle(logs, logs[0].dateStr, 14);
  assert.equal(dashboard.engagement.last7Days.length, 7);
  assert.ok(dashboard.todayLogsCount >= 1);

  const parsed = computeOfflineParsedEntry('Saat 21:30 domates salçası yedim, boğazda gıcık oldu');
  assert.equal(parsed.timeHHMM, '21:30');
  assert.ok(parsed.foods.some((f) => f.status === 'VERIFIED'));
  assert.ok(parsed.symptoms.some((s) => s.code === 'THROAT_IRRITATION'));
});
