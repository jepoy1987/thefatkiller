import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { foodPhotoMode, runStagingFoodPhotoCleanup, stagingPhotoCleanupConfig, stagingPhotoPilotId, stagingPhotoRequestAllowed } from '../server/food-photo/staging.ts';

const url = 'https://nxppfepdgvevlmthzacc.supabase.co';
const secret = 'staging-test-secret-only'.repeat(3);
const key = 'mock-service-key';
const userId = '22222222-2222-4222-8222-222222222222';
const pilotId = '55555555-5555-4555-8555-555555555555';
const env = {
  VERCEL: '1', VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'owner/phase2-integrated-qa', NEXT_PUBLIC_SUPABASE_URL: url,
  TFK_STAGING_FOOD_PHOTO_TEST_USER_ID: userId,
  SUPABASE_SERVICE_ROLE_KEY: key, TFK_STAGING_FOOD_PHOTO_CLEANUP_SECRET: secret,
  TFK_STAGING_FOOD_PHOTO_ENABLED: 'true', TFK_STAGING_FOOD_PHOTO_ANALYSIS_ID: pilotId, TFK_STAGING_FOOD_PHOTO_PILOT_EXPIRES_AT: new Date(Date.now()+15*60*1000).toISOString(), OPENAI_API_KEY: 'mock-ai-key', AI_FOOD_MODEL: 'mock-model',
};
const bearer = `Bearer ${secret}`;
const noFetch = async () => { throw new Error('unexpected external request'); };

test('only exact staging preview config qualifies', () => {
  assert.deepEqual(stagingPhotoCleanupConfig(env), { url, key, secret, userId });
  for (const patch of [
    { VERCEL_ENV: 'production' }, { VERCEL_ENV: 'development' }, { VERCEL_ENV: undefined },
    { NEXT_PUBLIC_SUPABASE_URL: undefined }, { NEXT_PUBLIC_SUPABASE_URL: url + '/' },
    { NEXT_PUBLIC_SUPABASE_URL: url + '.other.example' },
    { NEXT_PUBLIC_SUPABASE_URL: 'https://another.supabase.co' },
    { SUPABASE_URL: 'https://different.supabase.co' },
    { SUPABASE_SERVICE_ROLE_KEY: '' }, { TFK_STAGING_FOOD_PHOTO_CLEANUP_SECRET: 'short' },
    { TFK_STAGING_FOOD_PHOTO_CLEANUP_SECRET: ' '.repeat(40) },
    { SUPABASE_SERVICE_ROLE_KEY: secret }, { FOOD_PHOTO_CLEANUP_SECRET: secret },
    { OPENAI_API_KEY: secret },
    { VERCEL_GIT_COMMIT_REF: 'other-branch' }, { VERCEL_GIT_COMMIT_REF: undefined },
    { TFK_STAGING_FOOD_PHOTO_TEST_USER_ID: undefined }, { TFK_STAGING_FOOD_PHOTO_TEST_USER_ID: 'invalid' },
  ]) assert.equal(stagingPhotoCleanupConfig({ ...env, ...patch }), null);
  assert.ok(stagingPhotoCleanupConfig({ ...env, SUPABASE_URL: url }));
});

test('AI preview stays disabled without explicit opt-in, valid isolated config, and configured model/key', () => {
  assert.equal(foodPhotoMode(env, userId), 'openai');
  assert.equal(foodPhotoMode(env), 'disabled');
  assert.equal(foodPhotoMode(env, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), 'disabled');
  for (const patch of [
    { TFK_STAGING_FOOD_PHOTO_ENABLED: undefined }, { TFK_STAGING_FOOD_PHOTO_ENABLED: '1' },
    { TFK_STAGING_FOOD_PHOTO_ANALYSIS_ID: undefined }, { TFK_STAGING_FOOD_PHOTO_ANALYSIS_ID: 'invalid' },
    { TFK_STAGING_FOOD_PHOTO_PILOT_EXPIRES_AT: undefined }, { TFK_STAGING_FOOD_PHOTO_PILOT_EXPIRES_AT: '2000-01-01T00:00:00Z' },
    { TFK_STAGING_FOOD_PHOTO_PILOT_EXPIRES_AT: '2999-01-01T00:00:00Z' },
    { NEXT_PUBLIC_SUPABASE_URL: 'https://other.supabase.co' },
    { SUPABASE_URL: 'https://other.supabase.co' },
    { TFK_STAGING_FOOD_PHOTO_CLEANUP_SECRET: undefined }, { SUPABASE_SERVICE_ROLE_KEY: '' },
    { AI_FOOD_MODEL: undefined }, { OPENAI_API_KEY: undefined },
    { VERCEL_ENV: 'development' }, { VERCEL_ENV: undefined },
  ]) assert.equal(foodPhotoMode({ ...env, ...patch }, userId), 'disabled');
});

test('production mode and local mock preserve existing mode selection', () => {
  assert.equal(foodPhotoMode(), foodPhotoMode(process.env));
  assert.equal(foodPhotoMode({ ...env, VERCEL_ENV: 'production', TFK_STAGING_FOOD_PHOTO_ENABLED: undefined, TFK_STAGING_FOOD_PHOTO_CLEANUP_SECRET: undefined }), 'openai');
  assert.equal(foodPhotoMode({ ...env, VERCEL_ENV: 'production', OPENAI_API_KEY: undefined }), 'disabled');
  assert.equal(foodPhotoMode({ SUPABASE_SERVICE_ROLE_KEY: key, NEXT_PUBLIC_SUPABASE_URL: 'http://localhost:54321', AI_FOOD_LOCAL_MOCK: 'true' }), 'local_mock');
  assert.equal(foodPhotoMode({ SUPABASE_SERVICE_ROLE_KEY: key, NEXT_PUBLIC_SUPABASE_URL: 'https://other.supabase.co', AI_FOOD_LOCAL_MOCK: 'true' }), 'disabled');
});

test('ineligible deployment and credential mismatches never contact Supabase', async () => {
  let calls = 0;
  const fetcher = async () => { calls++; return new Response('[]'); };
  for (const patch of [{ VERCEL_ENV: 'production' }, { NEXT_PUBLIC_SUPABASE_URL: 'https://other.supabase.co' }, { TFK_STAGING_FOOD_PHOTO_CLEANUP_SECRET: undefined }]) {
    assert.equal((await runStagingFoodPhotoCleanup({ ...env, ...patch }, bearer, fetcher)).status, 404);
  }
  for (const auth of [null, 'Bearer wrong', secret, 'Bearer ' + secret + 'x']) {
    assert.equal((await runStagingFoodPhotoCleanup(env, auth, fetcher)).status, 401);
  }
  assert.equal(calls, 0);
});

test('cleanup can be verified before AI is enabled; only fixed photo RPC called on empty queue', async () => {
  const events = [];
  const result = await runStagingFoodPhotoCleanup({ ...env, TFK_STAGING_FOOD_PHOTO_ENABLED: undefined }, bearer, async (input, opts) => {
    const target = new URL(input);
    events.push({ origin: target.origin, path: target.pathname, method: opts.method, body: JSON.parse(opts.body) });
    assert.equal(opts.headers.Authorization, 'Bearer ' + key);
    assert.equal(opts.redirect, 'error');
    assert.equal(opts.cache, 'no-store');
    return Response.json([]);
  });
  assert.deepEqual(result, { status: 200, body: { examined: 0, cleared: 0, failed: 0 } });
  assert.deepEqual(events, [{ origin: url, path: '/rest/v1/rpc/claim_staging_food_photo_cleanup', method: 'POST', body: { p_limit: 20, p_user_id: userId } }]);
});

const row = {
  id: '11111111-1111-4111-8111-111111111111',
  user_id: userId,
  attempts: 1, cleanup_claim: '33333333-3333-4333-8333-333333333333',
  expires_at: '2020-01-01T00:00:00Z',
};
row.storage_path = `${row.user_id}/${row.id}-1.jpg`;

test('expired synthetic object removed then matching lease completed, only three photo endpoints', async () => {
  const calls = [];
  const result = await runStagingFoodPhotoCleanup(env, bearer, async (input, opts) => {
    const target = new URL(input);
    assert.equal(target.origin, url);
    calls.push({ path: target.pathname, method: opts.method, body: JSON.parse(opts.body) });
    if (calls.length === 1) return Response.json([row]);
    if (calls.length === 2) return Response.json([]);
    if (calls.length === 3) return Response.json(true);
    throw new Error('unexpected route');
  });
  assert.deepEqual(result, { status: 200, body: { examined: 1, cleared: 1, failed: 0 } });
  assert.deepEqual(calls, [
    { path: '/rest/v1/rpc/claim_staging_food_photo_cleanup', method: 'POST', body: { p_limit: 20, p_user_id: userId } },
    { path: '/storage/v1/object/food-analysis', method: 'DELETE', body: { prefixes: [row.storage_path] } },
    { path: '/rest/v1/rpc/complete_staging_food_photo_cleanup', method: 'POST', body: { p_id: row.id, p_user_id: row.user_id, p_claim: row.cleanup_claim, p_path: row.storage_path } },
  ]);
});

test('future expiry, different owner path, invalid lease and attempts do not delete or acknowledge', async () => {
  for (const patch of [
    { expires_at: '2999-01-01T00:00:00Z' }, { storage_path: 'someone-else/private.jpg' },
    { user_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', storage_path: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/'+row.id+'-1.jpg' },
    { storage_path: row.storage_path + '/..' }, { cleanup_claim: 'bad' }, { attempts: 4 },
  ]) {
    let calls = 0;
    const result = await runStagingFoodPhotoCleanup(env, bearer, async () => {
      calls++;
      return Response.json([{ ...row, ...patch }]);
    });
    assert.equal(calls, 1);
    assert.deepEqual(result, { status: 503, body: { examined: 1, cleared: 0, failed: 1 } });
  }
});

test('delete error does not acknowledge; backend failure responses are generic', async () => {
  let calls = 0;
  const failure = await runStagingFoodPhotoCleanup(env, bearer, async () => {
    calls++;
    return calls === 1 ? Response.json([row]) : new Response('PRIVATE', { status: 500 });
  });
  assert.equal(calls, 2);
  assert.deepEqual(failure, { status: 503, body: { examined: 1, cleared: 0, failed: 1 } });
  assert.deepEqual(await runStagingFoodPhotoCleanup(env, bearer, async () => new Response('PRIVATE', { status: 500 })), { status: 503, body: { error: 'Cleanup failed' } });
  assert.deepEqual(await runStagingFoodPhotoCleanup(env, bearer, noFetch), { status: 503, body: { error: 'Cleanup failed' } });
});

test('bounded batch rejection and failed acknowledgement', async () => {
  assert.deepEqual(await runStagingFoodPhotoCleanup(env, bearer, async () => Response.json(Array(21).fill(row))), { status: 503, body: { error: 'Cleanup failed' } });
  let count = 0;
  const result = await runStagingFoodPhotoCleanup(env, bearer, async () => {
    count++;
    return Response.json(count === 1 ? [{ ...row, storage_path: null }] : false);
  });
  assert.equal(count, 2);
  assert.deepEqual(result, { status: 503, body: { examined: 1, cleared: 0, failed: 1 } });
});

test('route is POST only, no account deletion or body-controlled arguments, no cached response', () => {
  const source = readFileSync(new URL('../app/api/internal/staging-food-photo-cleanup/route.ts', import.meta.url), 'utf8');
  assert.match(source, /export async function POST/);
  assert.doesNotMatch(source, /export async function GET|processAccountDeletions|request\.json\(/);
  assert.match(source, /runStagingFoodPhotoCleanup\(process\.env, request\.headers\.get\('authorization'\)\)/);
  assert.match(source, /'Cache-Control': 'no-store'/);
  const service = readFileSync(new URL('../server/food-photo/service.ts', import.meta.url), 'utf8');
  assert.match(service, /import \{ foodPhotoMode, stagingPhotoRequestAllowed \} from '\.\/staging'/);
  assert.match(service, /if\(mode==='disabled'\)throw/);
});

test('all preview entry points provide authenticated actor and deny before upload', () => {
  for (const path of ['../app/nutrition/photo/page.tsx', '../app/nutrition/photo/analyze/route.ts', '../app/nutrition/photo/[analysisId]/page.tsx']) {
    const source = readFileSync(new URL(path, import.meta.url), 'utf8');
    assert.match(source, /foodPhotoMode\(process\.env,user\.id\)/);
  }
  const route = readFileSync(new URL('../app/nutrition/photo/analyze/route.ts', import.meta.url), 'utf8');
  assert.ok(route.indexOf('foodPhotoMode(process.env,user.id)') < route.indexOf('formData()'));
  const service = readFileSync(new URL('../server/food-photo/service.ts', import.meta.url), 'utf8');
  assert.match(service, /foodPhotoMode\(process\.env,userId\)/);
});

test('preview pilot admits only its exact ID once per claim and forbids all explicit retries', () => {
  assert.equal(stagingPhotoPilotId(env,userId),pilotId);
  assert.equal(stagingPhotoRequestAllowed(env,userId,pilotId,false),true);
  assert.equal(stagingPhotoRequestAllowed(env,userId,pilotId,true),false);
  assert.equal(stagingPhotoRequestAllowed(env,userId,'66666666-6666-4666-8666-666666666666',false),false);
  assert.equal(stagingPhotoRequestAllowed(env,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',pilotId,false),false);
  assert.equal(stagingPhotoRequestAllowed({...env,TFK_STAGING_FOOD_PHOTO_ENABLED:'false'},userId,pilotId,false),false);
  assert.equal(stagingPhotoPilotId({...env,TFK_STAGING_FOOD_PHOTO_PILOT_EXPIRES_AT:new Date(100000).toISOString()},userId,100000),undefined);
  assert.equal(stagingPhotoRequestAllowed({...env,VERCEL_ENV:'production'},userId,pilotId,true),true);
  assert.equal(stagingPhotoRequestAllowed({},userId,pilotId,true),true);
  const route=readFileSync(new URL('../app/nutrition/photo/analyze/route.ts',import.meta.url),'utf8');
  assert.ok(route.indexOf('stagingPhotoRequestAllowed(process.env,user.id,id,retry)')<route.indexOf('await prepareFoodPhoto'));
  const service=readFileSync(new URL('../server/food-photo/service.ts',import.meta.url),'utf8');
  assert.ok(service.indexOf('stagingPhotoRequestAllowed(process.env,userId,id,retry)')<service.indexOf('await cleanupFoodPhotos(userId)'));
});
