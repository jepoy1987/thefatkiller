// Owner-only temporary staging fixture runner. Never deploy to production.
const REF = 'nxppfepdgvevlmthzacc';
const BASE = 'https://' + REF + '.supabase.co';
const NAME = 'tfk-staging-photo-scheduled';
const HARD_END = Date.parse('2027-01-04T01:00:00Z');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const HEX = /^[0-9a-f]{64}$/;
const STAMP = /^\d{10}$/;
type Env = Record<string, string | undefined>;
type CountResult = { result: string; examined: number; cleared: number; failed: number };
const hexBytes = (v: string) => Uint8Array.from(v.match(/../g) ?? [], s => Number.parseInt(s, 16));
const encoder = new TextEncoder();
const response = (status: number, result: string, examined = 0, cleared = 0, failed = 0) =>
  Response.json({ result, examined, cleared, failed }, { status, headers: {
    'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...(status === 405 ? {Allow:'POST'} : {}),
  } });
function configuration(env: Env, now: number) {
  const actor = env.TFK_STAGING_SCHEDULED_PHOTO_USER_ID;
  const fixture = env.TFK_STAGING_SCHEDULED_PHOTO_FIXTURE_ID;
  const secret = env.TFK_STAGING_SCHEDULED_PHOTO_HMAC_KEY;
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  const until = Date.parse(env.TFK_STAGING_SCHEDULED_PHOTO_UNTIL ?? '');
  if (env.SUPABASE_URL !== BASE || !env.DENO_DEPLOYMENT_ID?.startsWith(REF + '_') ||
      env.TFK_STAGING_SCHEDULED_PHOTO_ENABLED !== 'true' ||
      !actor || !UUID.test(actor) || !fixture || !UUID.test(fixture) ||
      !secret || !HEX.test(secret) || !key?.trim() || key === secret ||
      !Number.isFinite(until) || until > HARD_END || now >= until - 40000) return null;
  return {actor, fixture, secret, key, until};
}
export async function scheduledPhotoRetention(
  req: Request, env: Env, fetcher: typeof fetch = fetch, clock = Date.now,
  observe: (r: CountResult) => void = () => {},
): Promise<Response> {
  const now = clock();
  const cfg = configuration(env, now);
  if (!cfg) return response(404, 'unavailable');
  const url = new URL(req.url);
  if (url.search || url.hash || url.username || url.password ||
      !['/' + NAME, '/functions/v1/' + NAME].includes(url.pathname)) return response(404, 'unavailable');
  if (req.method !== 'POST') return response(405, 'method_not_allowed');
  // The deployed function MUST have verify_jwt=true. Gateway JWT alone is insufficient.
  const bearer = req.headers.get('authorization');
  const stamp = req.headers.get('x-tfk-issued-at') ?? '';
  const nonce = req.headers.get('x-tfk-nonce') ?? '';
  const signature = req.headers.get('x-tfk-signature') ?? '';
  if (!bearer || !/^Bearer [A-Za-z0-9_.-]{16,8192}$/.test(bearer) ||
      !STAMP.test(stamp) || !UUID.test(nonce) || !HEX.test(signature) ||
      Number(stamp)*1000 < now-60000 || Number(stamp)*1000 > now+5000) return response(401,'unauthorized');
  // No static secret is transmitted; HMAC binds time and nonce to one project/runner.
  // No request body, bucket, actor, fixture, limit, or endpoint is accepted from caller.
  try {
    const hmac = await crypto.subtle.importKey('raw',hexBytes(cfg.secret),{name:'HMAC',hash:'SHA-256'},false,['verify']);
    if (!await crypto.subtle.verify('HMAC', hmac, hexBytes(signature),
      encoder.encode('tfk-storage-retention-v1:' + REF + ':' + NAME + ':' + stamp + ':' + nonce))) return response(401,'unauthorized');
  } catch { return response(401,'unauthorized'); }
  const headers = {apikey:cfg.key,Authorization:'Bearer '+cfg.key,'Content-Type':'application/json'};
  const call = async (path: string, body: unknown, method='POST') => {
    if (clock() >= cfg.until-1000) throw new Error('deadline');
    const r = await fetcher(new URL(path,BASE),{method,headers,body:JSON.stringify(body),redirect:'error',
      cache:'no-store',signal:AbortSignal.timeout(8000)});
    if (!r.ok) throw new Error('operation failed');
    return r.json();
  };
  let examined=0,cleared=0,failed=0;
  try {
    const claim = await call('/rest/v1/rpc/claim_scheduled_staging_photo_fixture',{
      p_actor:cfg.actor,p_fixture:cfg.fixture,p_nonce:nonce,p_issued_at:new Date(Number(stamp)*1000).toISOString(),
    });
    if (claim?.result === 'empty') {
      try{observe({result:'ok',examined,cleared,failed});}catch{}
      return response(200,'ok');
    }
    if (claim?.result !== 'claimed') {
      try{observe({result:'blocked',examined,cleared,failed:1});}catch{}
      return response(409,'blocked',0,0,1);
    }
    examined=1;
    const row = claim.row;
    const expected = cfg.actor+'/'+cfg.fixture+'-1.jpg';
    if (!row || row.user_id!==cfg.actor || row.id!==cfg.fixture || row.storage_path!==expected ||
        row.attempts!==1 || !UUID.test(row.cleanup_claim??'') || !Number.isFinite(Date.parse(row.expires_at)) ||
        Date.parse(row.expires_at)>clock() || !Number.isFinite(Date.parse(row.cleanup_lease_until)) ||
        Date.parse(row.cleanup_lease_until)<=clock()) throw new Error('scope');
    // One exact Storage API path only, never SQL object deletion. Missing object is idempotent.
    const removed = await call('/storage/v1/object/food-analysis',{prefixes:[expected]},'DELETE');
    if (!Array.isArray(removed) || removed.length>1 || removed.some(o=>!o||o.name!==expected)) throw new Error('unexpected delete response');
    const ack = await call('/rest/v1/rpc/complete_scheduled_staging_photo_fixture',{
      p_actor:cfg.actor,p_fixture:cfg.fixture,p_nonce:nonce,p_claim:row.cleanup_claim,p_path:expected,
    });
    if (ack!==true) throw new Error('ack');
    cleared=1;
    try{observe({result:'ok',examined,cleared,failed});}catch{}
    return response(200,'ok',examined,cleared,failed);
  } catch {
    failed=1;
    try{observe({result:'failed',examined,cleared,failed});}catch{}
    return response(503,'failed',examined,cleared,failed);
  }
}
