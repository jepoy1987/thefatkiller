import { cleanupAuthorized, cleanupFoodPhotoBatch } from './cleanup.ts';

const STAGING_BRANCH = 'owner/phase2-integrated-qa';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STAGING_URL = 'https://nxppfepdgvevlmthzacc.supabase.co';
type Env = Record<string, string | undefined>;

export function stagingPhotoCleanupConfig(env: Env) {
  if (env.VERCEL_ENV !== 'preview' || env.VERCEL_GIT_COMMIT_REF !== STAGING_BRANCH || env.NEXT_PUBLIC_SUPABASE_URL !== STAGING_URL) return null;
  // Reject inconsistent server-only endpoint configuration too; never fall back to it.
  if (env.SUPABASE_URL !== undefined && env.SUPABASE_URL !== STAGING_URL) return null;
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  const secret = env.TFK_STAGING_FOOD_PHOTO_CLEANUP_SECRET;
  if (!key?.trim() || !secret || secret.length < 32 || !secret.trim() || secret === key
    || secret === env.FOOD_PHOTO_CLEANUP_SECRET || secret === env.OPENAI_API_KEY) return null;
  const userId = env.TFK_STAGING_FOOD_PHOTO_TEST_USER_ID;
  if (!userId || !UUID.test(userId) || userId !== userId.toLowerCase()) return null;
  return { url: STAGING_URL, key, secret, userId };
}

function previewRuntime(env: Env) {
  return env.VERCEL_ENV === 'preview' || Boolean(env.VERCEL && env.VERCEL_ENV !== 'production');
}

/** Every preview pilot has a single canonical UUID, a short expiry and no retry.
 * Existing claim_food_photo locks the owner and deduplicates a non-retry ID.
 * Keep the expired pilot tombstone through the lifetime of any enabled preview. */
export function stagingPhotoPilotId(env: Env, userId?: string, now = Date.now()): string | undefined {
  if (!previewRuntime(env)) return undefined;
  const config = stagingPhotoCleanupConfig(env);
  const id = env.TFK_STAGING_FOOD_PHOTO_ANALYSIS_ID;
  const deadline = Date.parse(env.TFK_STAGING_FOOD_PHOTO_PILOT_EXPIRES_AT ?? '');
  if (!config || userId !== config.userId || env.TFK_STAGING_FOOD_PHOTO_ENABLED !== 'true' ||
      !id || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id) ||
      !Number.isFinite(deadline) || deadline <= now || deadline > now + 30 * 60 * 1000) return undefined;
  return id;
}

/** Never relax production/local behavior; enforce the exact preview pilot ID
 * again at the server service boundary. */
export function stagingPhotoRequestAllowed(env: Env, userId: string, id: string, retry: boolean) {
  if (!previewRuntime(env)) return true;
  return !retry && stagingPhotoPilotId(env, userId) === id;
}

export function foodPhotoMode(env: Env = process.env, userId?: string): 'openai' | 'local_mock' | 'disabled' {
  if (!env.SUPABASE_SERVICE_ROLE_KEY) return 'disabled';
  // An externally supplied AI key must not activate preview AI on a different database.
  if (previewRuntime(env) && !stagingPhotoPilotId(env, userId)) return 'disabled';
  const url = env.NEXT_PUBLIC_SUPABASE_URL ?? '';
  if (!env.VERCEL && env.AI_FOOD_LOCAL_MOCK === 'true' && /^http:\/\/(127\.0\.0\.1|localhost):/.test(url)) return 'local_mock';
  return env.OPENAI_API_KEY && env.AI_FOOD_MODEL ? 'openai' : 'disabled';
}

type CleanupResponse = {
  status: 200 | 401 | 404 | 503;
  body: { error: string } | { examined: number; cleared: number; failed: number };
};

/** No request-controlled destination, path, batch size, target identity, or account actions. */
export async function runStagingFoodPhotoCleanup(
  env: Env, authorization: string | null, fetcher: typeof fetch = fetch,
): Promise<CleanupResponse> {
  const config = stagingPhotoCleanupConfig(env);
  if (!config) return { status: 404, body: { error: 'Not found' } };
  if (!cleanupAuthorized(authorization, config.secret)) return { status: 401, body: { error: 'Unauthorized' } };
  try {
    const result = await cleanupFoodPhotoBatch({ url: config.url, key: config.key, limit: 20, scopedUserId: config.userId }, fetcher);
    return { status: result.failed ? 503 : 200, body: result };
  } catch {
    return { status: 503, body: { error: 'Cleanup failed' } };
  }
}
