// Anonymous loopback-only smoke checks for two already-built local Next servers.
// Start with synthetic placeholder config and no service-role/provider credentials.
// This script never signs in, follows a redirect, submits personal data, or reaches a hosted app.
import assert from 'node:assert/strict';

function loopbackOrigin(input) {
  const url = new URL(input);
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port ||
      url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Expected an explicit http://127.0.0.1:PORT origin');
  }
  return url.origin;
}
const [memberArg, marketingArg] = process.argv.slice(2);
const member = loopbackOrigin(memberArg);
const marketing = loopbackOrigin(marketingArg);
assert.notEqual(member, marketing);
const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const publicMarketing = ['/', '/about', '/features', '/pricing', '/transformations', '/blog', '/help', '/contact', '/privacy', '/terms'];
const publicMember = ['/login', '/signup', '/forgot-password', '/auth/invite', '/account-deletion-requested'];
const protectedMember = [
  '/', '/dashboard', '/admin/support', '/check-ins', '/coach', '/coach/clients/' + id,
  '/coach/clients/' + id + '/reports', '/coaching', '/glp1', '/insights',
  '/insights/' + id, '/notifications',
  '/nutrition', '/nutrition/photo', '/nutrition/photo/' + id, '/onboarding',
  '/progress', '/reports', '/settings/account', '/settings/billing', '/settings/goals',
  '/settings/notifications', '/settings/profile', '/training', '/training/sessions/' + id,
  '/training/workouts/new', '/training/workouts/' + id,
];

const evidence = { passed: 0, failed: 0, checks: [], headers: {} };
async function check(name, fn) {
  try {
    const detail = await fn();
    evidence.passed++;
    evidence.checks.push({ name, result: 'PASS', detail });
  } catch (error) {
    evidence.failed++;
    evidence.checks.push({ name, result: 'FAIL', error: String(error.message) });
  }
}
async function request(origin, path, init = {}) {
  const url = new URL(path, origin);
  assert.equal(url.origin, origin);
  const response = await fetch(url, { ...init, redirect: 'manual', signal: AbortSignal.timeout(15000) });
  return response;
}
const headerNames = ['content-security-policy', 'strict-transport-security', 'x-content-type-options', 'x-frame-options', 'referrer-policy', 'permissions-policy', 'cache-control', 'x-powered-by'];
function headers(r) { return Object.fromEntries(headerNames.map(k => [k, r.headers.get(k)])); }
function assertRedirect(r, origin, destination) {
  assert.ok([301, 302, 303, 307, 308].includes(r.status), 'Expected redirect; got ' + r.status);
  const target = new URL(r.headers.get('location') ?? '', origin);
  assert.equal(target.origin, origin);
  assert.equal(target.pathname, destination);
}
for (const path of publicMarketing) await check('marketing ' + path, async () => {
  const r = await request(marketing, path); assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type') ?? '', /text\/html/);
  const body = await r.text(); assert.match(body, /<h1[\s>]/i);
  if (path === '/') evidence.headers.marketingHome = headers(r);
  return r.status;
});
for (const path of publicMember) await check('member public ' + path, async () => {
  const r = await request(member, path); assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type') ?? '', /text\/html/);
  assert.match(await r.text(), /<h1[\s>]/i);
  if (path === '/login') evidence.headers.memberLogin = headers(r);
  return r.status;
});
for (const path of protectedMember) await check('anonymous protected ' + path, async () => {
  const r = await request(member, path);
  if (r.status === 200) {
    // React streaming can emit a safe Next redirect after the initial status is sent.
    const body = await r.text();
    assert.match(body, /NEXT_REDIRECT;(?:replace|push);\/login;307;|http-equiv="refresh" content="[^"]*url=\/login"/i);
    return '200 streamed login redirect';
  }
  assertRedirect(r, member, '/login');
  return r.status;
});
for (const path of ['/journeys', '/journeys/lose']) await check('preview-only curriculum is unavailable outside approved preview ' + path, async () => {
  const r = await request(member, path);
  assert.equal(r.status, 404);
  return r.status;
});
for (const [path, destination] of [
  ['/reset-password', '/forgot-password'],
  ['/auth/callback', '/login'],
  ['/auth/recovery-callback', '/forgot-password'],
]) await check('missing recovery authorization ' + path, async () => {
  const r = await request(member, path);
  assertRedirect(r, member, destination);
  assert.doesNotMatch(r.headers.get('set-cookie') ?? '', /tfk_recovery=1/);
  return r.status;
});
await check('rejected synthetic confirmation code does not redirect externally', async () => {
  const r = await request(member, '/auth/callback?code=local-invalid&next=https%3A%2F%2Fexample.invalid%2F');
  assertRedirect(r, member, '/login');
  assert.doesNotMatch(r.headers.get('set-cookie') ?? '', /tfk_recovery=1/);
  return r.status;
});
await check('unauthenticated progress media is opaque and private', async () => {
  for (const value of [id, 'invalid-id']) {
    const r = await request(member, '/api/progress-photo/' + value);
    assert.equal(r.status, 404); assert.equal(await r.text(), '');
    assert.match(r.headers.get('cache-control') ?? '', /private.*no-store/);
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(r.headers.get('cross-origin-resource-policy'), 'same-origin');
    assert.equal(r.headers.get('referrer-policy'), 'no-referrer');
    assert.match(r.headers.get('content-security-policy') ?? '', /default-src 'none'/);
    evidence.headers.privateMedia = headers(r);
  }
  return '404, empty, private and restricted';
});
for (const [path, status, origin] of [
  ['/api/internal/food-photo-cleanup', 401],
  ['/api/internal/staging-food-photo-cleanup', 404],
  ['/nutrition/photo/analyze', 403, 'https://example.invalid'],
  ['/nutrition/photo/analyze', 401, member],
]) await check('denied local POST ' + path + ' expected ' + status, async () => {
  const r = await request(member, path, { method: 'POST', headers: origin ? { origin } : {} });
  assert.equal(r.status, status); return r.status;
});
await check('PWA manifest and all local icons', async () => {
  const r = await request(member, '/manifest.webmanifest'); assert.equal(r.status, 200);
  const manifest = await r.json();
  assert.equal(manifest.display, 'standalone'); assert.equal(manifest.start_url, '/'); assert.equal(manifest.scope, '/');
  assert.ok(manifest.icons?.length >= 3);
  for (const icon of manifest.icons) {
    assert.ok(icon.src.startsWith('/icons/'));
    const img = await request(member, icon.src);
    assert.equal(img.status, 200); assert.match(img.headers.get('content-type') ?? '', /^image\/png/);
    assert.ok((await img.arrayBuffer()).byteLength > 0);
  }
  return manifest.icons.length + ' icons';
});
console.log(JSON.stringify(evidence, null, 2));
if (evidence.failed) process.exitCode = 1;
