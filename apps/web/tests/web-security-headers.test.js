import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createWebSecurityHeaders } from '../../../packages/config/web-security-headers.mjs';

const require = createRequire(import.meta.url);
const { tryToParsePath } = require('next/dist/lib/try-to-parse-path');
const prod = { NODE_ENV: 'production', NEXT_PUBLIC_SUPABASE_URL: 'https://auth.example.invalid' };

function headersAt(app, path, env = prod) {
  const output = new Map();
  for (const rule of createWebSecurityHeaders(app, env)) {
    const parsed = tryToParsePath(rule.source);
    assert.ok(parsed.regexStr, 'Invalid Next source: ' + rule.source);
    if (new RegExp(parsed.regexStr).test(path)) for (const header of rule.headers) output.set(header.key.toLowerCase(), header.value);
  }
  return output;
}

test('member production pages receive framing, MIME, referrer, permission and host-only HSTS', () => {
  const h = headersAt('member', '/login');
  assert.equal(h.get('x-content-type-options'), 'nosniff');
  assert.equal(h.get('x-frame-options'), 'DENY');
  assert.equal(h.get('referrer-policy'), 'no-referrer');
  assert.match(h.get('permissions-policy'), /camera=\(self\)/);
  assert.match(h.get('permissions-policy'), /microphone=\(\)/);
  assert.equal(h.get('strict-transport-security'), 'max-age=31536000');
  assert.doesNotMatch(h.get('strict-transport-security'), /includeSubDomains|preload/i);
});

test('structural CSP is enforced but resource restrictions are observe-only', () => {
  const h = headersAt('member', '/dashboard');
  const enforced = h.get('content-security-policy');
  for (const part of ["frame-ancestors 'none'", "frame-src 'none'", "base-uri 'self'", "object-src 'none'", "form-action 'self'"]) assert.ok(enforced.includes(part));
  assert.doesNotMatch(enforced, /script-src|default-src|connect-src/);
  const observed = h.get('content-security-policy-report-only');
  assert.match(observed, /script-src 'self' 'unsafe-inline'/);
  assert.match(observed, /style-src 'self' 'unsafe-inline'/);
  assert.doesNotMatch(observed, /unsafe-eval|report-uri|report-to/);
  assert.match(observed, /img-src 'self' data: blob:/);
  assert.match(observed, /connect-src 'self' https:\/\/auth\.example\.invalid wss:\/\/auth\.example\.invalid/);
});

test('private media namespace never receives either general CSP, including invalid/deep paths', () => {
  for (const path of ['/api/progress-photo', '/api/progress-photo/', '/api/progress-photo/invalid', '/api/progress-photo/a/b']) {
    const h = headersAt('member', path);
    assert.equal(h.has('content-security-policy'), false);
    assert.equal(h.has('content-security-policy-report-only'), false);
    assert.equal(h.has('cache-control'), false);
    assert.equal(h.get('referrer-policy'), 'no-referrer');
    assert.equal(h.get('x-content-type-options'), 'nosniff');
  }
  assert.ok(headersAt('member', '/api/progress-photo-other').has('content-security-policy'));
});

test('account credentials and confirmation/recovery routes are no-store; static assets retain their own cache policy', () => {
  for (const path of ['/auth/invite', '/auth/callback', '/auth/recovery-callback', '/login', '/signup', '/forgot-password', '/reset-password']) {
    assert.equal(headersAt('member', path).get('cache-control'), 'private, no-store, max-age=0');
  }
  for (const path of ['/manifest.webmanifest', '/icons/tfk-192.png', '/_next/static/chunks/app.js', '/dashboard']) assert.equal(headersAt('member', path).has('cache-control'), false);
});

test('marketing is independent of configured member service and preserves default cache', () => {
  const h = headersAt('marketing', '/pricing');
  assert.equal(h.get('referrer-policy'), 'strict-origin-when-cross-origin');
  assert.match(h.get('permissions-policy'), /camera=\(\)/);
  assert.match(h.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.match(h.get('content-security-policy-report-only'), /connect-src 'self';/);
  assert.doesNotMatch(h.get('content-security-policy-report-only'), /auth\.example\.invalid/);
  assert.equal(h.has('cache-control'), false);
});

test('invalid, credentialed, wildcard, injection, path and non-loopback HTTP service origins fail closed', () => {
  const bad = ['https://user:pass@auth.example.invalid', 'https://*.example.invalid', 'https://auth.example.invalid/a', 'https://auth.example.invalid/?x=1', 'https://auth.example.invalid/#a', 'http://auth.example.invalid', 'https://auth.example.invalid;script-src *', 'https://auth.example.invalid\r\nX-Test: bad', 'data:text/plain,foo'];
  for (const value of bad) {
    const h = headersAt('member', '/', { NODE_ENV: 'production', NEXT_PUBLIC_SUPABASE_URL: value }).get('content-security-policy-report-only');
    assert.match(h, /connect-src 'self';/);
    assert.doesNotMatch(h, /auth\.example\.invalid|X-Test|user:pass|script-src \*/);
  }
});

test('loopback production rehearsal permits only the exact local HTTP/WS port in report-only policy', () => {
  const h = headersAt('member', '/', { NODE_ENV: 'production', NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:32123' });
  assert.match(h.get('content-security-policy-report-only'), /connect-src 'self' http:\/\/127\.0\.0\.1:32123 ws:\/\/127\.0\.0\.1:32123;/);
  assert.doesNotMatch(h.get('content-security-policy-report-only'), /localhost:\*|wss?:\*/);
});

test('development retains safe structural policy without TLS state or production reporting', () => {
  const h = headersAt('member', '/login', { NODE_ENV: 'development', NEXT_PUBLIC_SUPABASE_URL: 'http://localhost:54321' });
  assert.ok(h.has('content-security-policy'));
  assert.equal(h.has('strict-transport-security'), false);
  assert.equal(h.has('content-security-policy-report-only'), false);
});

test('both configs disable framework disclosure and use common header builder', async () => {
  const member = (await import('../next.config.mjs')).default;
  const marketing = (await import('../../website/next.config.mjs')).default;
  for (const config of [member, marketing]) { assert.equal(config.poweredByHeader, false); assert.ok((await config.headers()).length > 0); }
});
