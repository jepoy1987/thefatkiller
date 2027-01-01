// Build-time web response policy only; no runtime credentials or network access.
// Keep the stricter, route-owned private-media CSP and cache policy independent.
const structuralPolicy = [
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "frame-src 'none'",
  "form-action 'self'",
].join('; ');

function publicServiceOrigin(value) {
  if (typeof value !== 'string' || !value || /[\s;,\u0000-\u001f\u007f]/u.test(value)) return null;
  try {
    const url = new URL(value);
    const localHttp = url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
    if (url.protocol !== 'https:' && !localHttp) return null;
    if (url.username || url.password || url.pathname !== '/' || url.search || url.hash || url.hostname.includes('*')) return null;
    return url.origin;
  } catch {
    return null;
  }
}

function reportPolicy(member, env) {
  const service = member ? publicServiceOrigin(env.NEXT_PUBLIC_SUPABASE_URL) : null;
  const connections = ["'self'"];
  if (service) {
    connections.push(service);
    connections.push(service.replace(/^https:/, 'wss:').replace(/^http:/, 'ws:'));
  }
  // Next emits inline bootstrap scripts and app components use inline styles.
  // Observe a resource policy before enforcing it; do not add unsafe-eval,
  // a wildcard provider or an external reporting endpoint.
  return [
    structuralPolicy,
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:" + (service ? ' ' + service : ''),
    "font-src 'self' data:",
    'connect-src ' + connections.join(' '),
    "worker-src 'self' blob:",
    "media-src 'self' blob:",
    "manifest-src 'self'",
  ].join('; ');
}

export function createWebSecurityHeaders(app, env = process.env) {
  if (app !== 'member' && app !== 'marketing') throw new Error('Unknown TFK web header scope');
  const member = app === 'member';
  const production = env.NODE_ENV === 'production';
  const common = [
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    { key: 'X-Frame-Options', value: 'DENY' },
    { key: 'Referrer-Policy', value: member ? 'no-referrer' : 'strict-origin-when-cross-origin' },
    { key: 'Permissions-Policy', value: 'camera=' + (member ? '(self)' : '()') + ', microphone=(), geolocation=(), payment=(), usb=()' },
  ];
  // Host-only and no preload; browsers honor HSTS only over TLS.
  if (production) common.push({ key: 'Strict-Transport-Security', value: 'max-age=31536000' });

  const csp = [{ key: 'Content-Security-Policy', value: structuralPolicy }];
  if (production) csp.push({ key: 'Content-Security-Policy-Report-Only', value: reportPolicy(member, env) });
  const rules = [
    { source: '/:path*', headers: common },
    // Exclude the whole private-media namespace, including its errors. Its
    // route handler supplies default-src 'none'; sandbox and private no-store.
    { source: member ? '/((?!api/progress-photo(?:/|$)).*)' : '/:path*', headers: csp },
  ];
  if (member) {
    const noStore = [{ key: 'Cache-Control', value: 'private, no-store, max-age=0' }];
    for (const source of ['/auth/:path*', '/login', '/signup', '/forgot-password', '/reset-password']) {
      rules.push({ source, headers: noStore });
    }
  }
  return rules;
}
