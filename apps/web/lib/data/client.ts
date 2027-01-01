import { createClient as createSessionClient } from '../supabase/server';
import { legacyFeatureAvailable } from '../../features/safety/release-boundary';

export type WebSupabaseClient = Awaited<ReturnType<typeof createSessionClient>>;
// A direct server action may arrive on an allowed account route. Reject at
// the legacy data boundary too, before using any user-scoped data client.
export async function createClient(): Promise<WebSupabaseClient> {
  if (!legacyFeatureAvailable()) throw new Error('Legacy product unavailable');
  return createSessionClient();
}
