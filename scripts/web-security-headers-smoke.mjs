// Production-mode HTTP smoke for already-running loopback-only web servers.
// Use only with synthetic credentials, no provider secrets, no hosted destinations.
import assert from 'node:assert/strict';

function origin(input) {
  const u = new URL(input);
  if (u.protocol !== 'http:' || u.hostname !== '127.0.0.1' || !u.port ||
      u.username || u.password || u.pathname !== '/' || u.search || u.hash) throw new Error('Expected explicit HTTP loopback origin');
  return u.origin;
}
const [member, marketing, service] = process.argv.slice(2).map(origin);
assert.equal(new Set([member, marketing, service]).size, 3);
const checks = [];
async function check(name, run) {
  try { await run(); checks.push({ name, pass: true }); }
  catch (error) { checks.push({ name, pass: false, error: error.message }); }
}
async function request(base, path, init = {}) {
  const u = new URL(path, base); assert.equal(u.origin, base);
  return fetch(u, { ...init, redirect: 'manual', signal: AbortSignal.timeout(15000) });
}
function baseline(r, app) {
  const h = r.headers;
  assert.equal(h.get('x-content-type-options'), 'nosniff');
  assert.equal(h.get('x-frame-options'), 'DENY');
  assert.equal(h.get('referrer-policy'), app === 'member' ? 'no-referrer' : 'strict-origin-when-cross-origin');
  assert.match(h.get('permissions-policy') ?? '', /microphone=\(\)/);
  assert.match(h.get('permissions-policy') ?? '', app === 'member' ? /camera=\(self\)/ : /camera=\(\)/);
  assert.equal(h.get('strict-transport-security'), 'max-age=31536000');
  assert.equal(h.get('x-powered-by'), null);
}
function csp(r, app) {
  const enforced = r.headers.get('content-security-policy') ?? '';
  for (const clause of ["frame-ancestors 'none'", "frame-src 'none'", "object-src 'none'", "base-uri 'self'", "form-action 'self'"]) assert.ok(enforced.includes(clause), clause);
  assert.doesNotMatch(enforced, /script-src|default-src|connect-src/);
  const report = r.headers.get('content-security-policy-report-only') ?? '';
  assert.match(report, /script-src 'self' 'unsafe-inline'/);
  assert.match(report, /style-src 'self' 'unsafe-inline'/);
  assert.doesNotMatch(report, /unsafe-eval|report-uri|report-to/);
  if (app === 'member') {
    assert.ok(report.includes("connect-src 'self' " + service + ' ' + service.replace('http:', 'ws:') + ';'));
  } else assert.match(report, /connect-src 'self';/);
}
for (const [base, app, path] of [
  [member, 'member', '/login'], [member, 'member', '/signup'], [member, 'member', '/forgot-password'],
  [member, 'member', '/auth/invite'], [member, 'member', '/manifest.webmanifest'],
  [member, 'member', '/icons/tfk-192.png'], [marketing, 'marketing', '/'], [marketing, 'marketing', '/pricing'],
]) await check(app + ' ' + path + ' headers', async () => {
  const r = await request(base, path); assert.equal(r.status, 200); baseline(r, app); csp(r, app);
  if (['/login', '/signup', '/forgot-password', '/auth/invite'].includes(path)) assert.match(r.headers.get('cache-control') ?? '', /no-store/);
});
for (const path of ['/auth/callback', '/auth/recovery-callback', '/reset-password']) await check('credential redirect ' + path, async () => {
  const r = await request(member, path); assert.ok([303, 307, 308].includes(r.status));
  const target = new URL(r.headers.get('location'), member);
  assert.equal(target.origin, member);
  baseline(r, 'member'); csp(r, 'member');
  assert.match(r.headers.get('cache-control') ?? '', /no-store/);
});
await check('private progress media retains route-owned policy and opaque denial', async () => {
  const r = await request(member, '/api/progress-photo/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
  assert.equal(r.status, 404); assert.equal(await r.text(), '');
  baseline(r, 'member');
  assert.equal(r.headers.get('content-security-policy'), "default-src 'none'; sandbox");
  assert.equal(r.headers.get('content-security-policy-report-only'), null);
  assert.equal(r.headers.get('cache-control'), 'private, no-store, max-age=0');
  assert.equal(r.headers.get('cross-origin-resource-policy'), 'same-origin');
});
for (const [base, app, page] of [[member, 'member', '/login'], [marketing, 'marketing', '/']]) await check(app + ' immutable asset cache preserved', async () => {
  const document = await request(base, page);
  const match = (await document.text()).match(/(?:src|href)="(\/_next\/static\/[^"]+\.(?:js|css))"/);
  assert.ok(match, 'Expected a Next static asset');
  const r = await request(base, match[1]); assert.equal(r.status, 200); baseline(r, app);
  assert.match(r.headers.get('cache-control') ?? '', /immutable/);
});
await check('marketing static cache preserved without blanket no-store', async () => {
  const r = await request(marketing, '/'); assert.equal(r.status, 200);
  assert.doesNotMatch(r.headers.get('cache-control') ?? '', /no-store/);
});
await check('unknown route carries baseline headers', async () => {
  const r = await request(marketing, '/tfk-local-header-check-not-a-page'); assert.equal(r.status, 404);
  baseline(r, 'marketing'); csp(r, 'marketing');
});
await check('internal worker remains closed and baseline policy applies', async () => {
  const r = await request(member, '/api/internal/food-photo-cleanup', { method: 'POST' });
  assert.equal(r.status, 401); baseline(r, 'member'); csp(r, 'member');
});
const passed = checks.filter(c => c.pass).length;
console.log(JSON.stringify({ passed, failed: checks.length - passed, checks }, null, 2));
if (passed !== checks.length) process.exitCode = 1;
