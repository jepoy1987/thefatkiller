import 'server-only';
import { notFound } from 'next/navigation';
import { legacyFeatureAvailable } from '../../features/safety/release-boundary';

// Middleware remains the primary route decision. Prerendering and an
// independently invoked page must also fail closed before legacy data I/O.
// This does not enable the legacy adapter, even for an authenticated admin.
export function requireLegacyPage(): void {
  if (!legacyFeatureAvailable()) notFound();
}
