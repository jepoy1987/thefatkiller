// Owner-authorized manual staging-only QA runner; never global cleanup.
import { cleanupAuthorized, cleanupFoodPhotoBatch } from './cleanup.ts';

const REF = 'nxppfepdgvevlmthzacc';
const STAGING_URL = `https://${REF}.supabase.co`;
const NAME = 'tfk-staging-photo-retention';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const SECRET = /^[0-9a-f]{64}$/;
type Env = Record<string, string | undefined>;
type Counts = { examined: number; cleared: number; failed: number };
type Observe = (outcome: { result: 'ok' | 'failed'; counts?: Counts }) => void;

function config(env: Env) {
  const userId = env.TFK_STAGING_PHOTO_RUNNER_USER_ID;
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  const fixtureId = env.TFK_STAGING_PHOTO_RUNNER_FIXTURE_ID;
  const secret = env.TFK_STAGING_PHOTO_RUNNER_SECRET;
  if (env.SUPABASE_URL !== STAGING_URL || !env.DENO_DEPLOYMENT_ID?.startsWith(`${REF}_`) ||
      env.TFK_STAGING_PHOTO_RUNNER_ENABLED !== 'true' || !userId || !UUID.test(userId) || !fixtureId || !UUID.test(fixtureId) ||
      !key?.trim() || !secret || !SECRET.test(secret) || key === secret) return null;
  return { userId, fixtureId, key, secret };
}

function reply(status: number, result: string, counts?: Counts) {
  return Response.json(counts === undefined ? { result } : { result, ...counts }, { status,
    headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
      ...(status === 405 ? { Allow: 'POST' } : {}) } });
}

/** Requires gateway verify_jwt=true AND an independent runner secret header.
 * The JWT alone is never sufficient. Values or body data cannot select a user,
 * a path, a bucket, a database, a limit, or a service. No global cleanup. */
export async function stagingPhotoRetention(
  request: Request, env: Env, fetcher: typeof fetch = fetch, observe: Observe = () => {},
): Promise<Response> {
  const cfg = config(env);
  if (!cfg) return reply(404, 'unavailable');
  let url: URL;
  try { url = new URL(request.url); } catch { return reply(404, 'unavailable'); }
  if (url.search || url.hash || url.username || url.password ||
      ![`/${NAME}`, `/functions/v1/${NAME}`].includes(url.pathname)) return reply(404, 'unavailable');
  if (request.method !== 'POST') return reply(405, 'method_not_allowed');
  const gatewayAuth = request.headers.get('authorization');
  const supplied = request.headers.get('x-tfk-cleanup-secret');
  // Gateway validates the JWT. Reject callers even with a JWT unless they
  // possess the dedicated cron credential. Never log either header.
  if (!gatewayAuth || !/^Bearer [A-Za-z0-9_.-]{16,8192}$/.test(gatewayAuth) ||
      !supplied || !SECRET.test(supplied) || !cleanupAuthorized(`Bearer ${supplied}`, cfg.secret)) {
    return reply(401, 'unauthorized');
  }
  // No request body is used; selectors are fixed in the authorized server configuration.
  try {
    // No row payloads: verify only aggregate eligibility for the authorized account.
    const eligible = new URL('/rest/v1/food_photo_analyses', STAGING_URL);
    eligible.searchParams.set('select', 'id');
    eligible.searchParams.set('user_id', 'eq.' + cfg.userId);
    eligible.searchParams.set('expires_at', 'lte.' + new Date().toISOString());
    eligible.searchParams.set('or', '(status.neq.expired,storage_path.not.is.null)');
    const countRows = async (target: URL) => {
      const response = await fetcher(target, { method: 'HEAD', headers: {
        apikey: cfg.key, Authorization: 'Bearer ' + cfg.key, Prefer: 'count=exact',
      }, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(8000) });
      const match = /\/(\d+)$/.exec(response.headers.get('content-range') ?? '');
      if (!response.ok || !match) throw new Error('Eligibility unavailable');
      return Number(match[1]);
    };
    const total = await countRows(eligible);
    if (total === 0) return reply(200, 'ok', { examined: 0, cleared: 0, failed: 0 });
    if (total !== 1) return reply(409, 'scope_conflict');
    eligible.searchParams.set('id', 'eq.' + cfg.fixtureId);
    if (await countRows(eligible) !== 1) return reply(409, 'scope_conflict');
    const counts = await cleanupFoodPhotoBatch({ url: STAGING_URL, key: cfg.key, limit: 1,
      scopedUserId: cfg.userId, expectedRowId: cfg.fixtureId }, fetcher);
    const result = counts.failed ? 'failed' : 'ok';
    observe({ result, counts });
    return reply(counts.failed ? 503 : 200, result, counts);
  } catch {
    try { observe({ result: 'failed' }); } catch { /* never expose telemetry errors */ }
    return reply(503, 'failed');
  }
}
