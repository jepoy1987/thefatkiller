// Initial release candidate only: legacy features are deliberately quarantined.
// Consent is not feature authorization. No environment switch or claimed role
// can enable the legacy adapters; a reviewed implementation is required.
export function legacyFeatureAvailable(): boolean { return false; }

const accountRoutes = new Set([
  '/login', '/signup', '/forgot-password', '/reset-password',
  '/auth/callback', '/auth/recovery-callback', '/auth/invite',
  '/account-deletion-requested', '/settings/account', '/safety/setup',
  '/manifest.webmanifest', '/manifest.json',
]);
const maintenanceRoutes = new Set([
  '/api/internal/food-photo-cleanup', '/api/internal/staging-food-photo-cleanup',
]);
export function releaseRouteDecision(path: string, method: string, signedIn: boolean): 'allow' | 'setup' | 'login' | 'deny' {
  if (accountRoutes.has(path) || maintenanceRoutes.has(path)) return 'allow';
  if (method !== 'GET' && method !== 'HEAD') return 'deny';
  if (path.startsWith('/api/') || path.startsWith('/nutrition/photo/analyze')) return 'deny';
  return signedIn ? 'setup' : 'login';
}
