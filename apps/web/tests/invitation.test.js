import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import * as zod from 'zod';
import { createClient } from '@supabase/supabase-js';

async function load(path, imports = {}, extra = {}) {
  const context = {
    exports: {}, FormData, URLSearchParams,
    process: { env: { NEXT_PUBLIC_SUPABASE_URL: 'https://db.example', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'public-test-key' } },
    require(name) {
      if (name in imports) return imports[name];
      throw new Error(`Unexpected import ${name}`);
    }, ...extra,
  };
  const source = await readFile(new URL(path, import.meta.url), 'utf8');
  vm.runInNewContext(ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, context);
  return context.exports;
}

const invitation = await load('../features/auth/invitation.ts');
const validation = await load('../../../packages/validation/src/index.ts', { zod });
const initial = { kind: 'idle', message: '' };
const token = 'a'.repeat(64);
const strong = 'Fixture-password1! ';
const user = { id: 'synthetic-invitee' };
const validResponse = { data: { session: { user }, user }, error: null };
const redirectTarget = '/login?message=Password%20created.%20Please%20sign%20in.';

class Redirect extends Error {
  constructor(path) { super(path); this.path = path; }
}
function form({ hash = token, password = strong, confirmation = password } = {}) {
  const data = new FormData();
  if (hash !== null) data.set('token_hash', hash);
  data.set('password', password);
  data.set('confirm_password', confirmation);
  return data;
}
const plain = (value) => JSON.parse(JSON.stringify(value));

async function fixture(overrides = {}) {
  const calls = [];
  const observed = async () => { throw new Error('Unexpected network call'); };
  const auth = {
    verifyOtp: async (args) => { calls.push(['verify', plain(args)]); return validResponse; },
    getUser: async () => { calls.push(['user']); return { data: { user }, error: null }; },
    updateUser: async (args) => { calls.push(['update', plain(args)]); return { error: null }; },
    signOut: async (args) => { calls.push(['signout', plain(args)]); return { error: null }; },
    ...overrides,
  };
  const actions = await load('../server/actions/invitation.ts', {
    '@supabase/supabase-js': { createClient: (url, key, options) => {
      calls.push(['client', url, key, plain(options.auth)]);
      assert.equal(options.global.fetch, observed);
      return { auth };
    } },
    '@tfk/validation': validation,
    'next/navigation': { redirect: (path) => { calls.push(['redirect', path]); throw new Redirect(path); } },
    '../../features/auth/invitation': invitation,
    '../observability': { observedSupabaseFetch: observed },
  });
  return { accept: (data) => actions.acceptInvitation(initial, data), calls };
}

test('only an exact invitation hash fragment is accepted', () => {
  assert.equal(invitation.readInvitationFragment('#token_hash=' + token), token);
  for (const bad of [
    '', '?token_hash=' + token, '#token_hash=short', '#token_hash=' + token + '&token_hash=' + token,
    '#token_hash=' + token + '&type=recovery', '#token_hash=' + token + '&next=https://other.example',
    '#access_token=' + token + '&refresh_token=' + token, '#token_hash=' + 'a'.repeat(257),
    '#token_hash=' + 'a'.repeat(64) + '%20',
  ]) assert.equal(invitation.readInvitationFragment(bad), null);
});

test('missing and malformed tokens and weak or mismatched passwords never contact Auth', async () => {
  const { accept, calls } = await fixture();
  for (const hash of [null, '', 'invalid', 'a'.repeat(257), 'a'.repeat(64) + ' ']) {
    assert.equal((await accept(form({ hash }))).kind, 'invalid');
  }
  const duplicate = form();
  duplicate.append('token_hash', token);
  assert.equal((await accept(duplicate)).kind, 'invalid');
  for (const data of [
    form({ password: 'short' }), form({ password: 'alllowercase1!' }),
    form({ confirmation: 'Different-password1!' }),
  ]) assert.equal((await accept(data)).kind, 'retry');
  assert.deepEqual(calls, []);
});

test('valid invite uses an isolated client, remote identity, exact password, local signout and fixed redirect', async () => {
  const { accept, calls } = await fixture();
  const data = form();
  data.set('email', 'other@example.com');
  data.set('user_id', 'different-user');
  data.set('type', 'recovery');
  data.set('role', 'admin');
  data.set('next', 'https://untrusted.example');
  await assert.rejects(() => accept(data), error => error.path === redirectTarget);
  assert.deepEqual(calls, [
    ['client', 'https://db.example', 'public-test-key', { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }],
    ['verify', { token_hash: token, type: 'invite' }], ['user'], ['update', { password: strong }],
    ['signout', { scope: 'local' }], ['redirect', redirectTarget],
  ]);
});

test('expired or wrong-type token never updates a password, including provider errors', async () => {
  const { accept, calls } = await fixture({ verifyOtp: async () => ({ data: { session: null, user: null }, error: { message: 'private provider detail' } }) });
  const result = await accept(form());
  assert.equal(result.kind, 'invalid');
  assert.doesNotMatch(result.message, /private provider/);
  assert.equal(calls.length, 1);
});

test('unverified or mismatched identity cannot change a password; temporary session revoked', async () => {
  for (const getUser of [
    async () => ({ data: { user: { id: 'different' } }, error: null }),
    async () => ({ data: { user: null }, error: { message: 'provider detail' } }),
    async () => { throw new Error('provider detail'); },
  ]) {
    const { accept, calls } = await fixture({ getUser });
    const result = await accept(form());
    assert.equal(result.kind, 'recovery');
    assert.doesNotMatch(result.message, /provider detail/);
    assert.deepEqual(calls.slice(1), [['verify', { token_hash: token, type: 'invite' }], ['signout', { scope: 'local' }]]);
  }
});

test('after a consumed invite, password update failures direct to secure recovery with no provider details', async () => {
  for (const updateUser of [
    async () => ({ error: { message: 'provider detail' } }),
    async () => { throw new Error('provider detail'); },
  ]) {
    const { accept, calls } = await fixture({ updateUser });
    const result = await accept(form());
    assert.equal(result.kind, 'recovery');
    assert.doesNotMatch(result.message, /provider detail/);
    assert.deepEqual(calls.at(-1), ['signout', { scope: 'local' }]);
  }
});

test('replayed token is rejected after first successful redemption', async () => {
  let used = false;
  const { accept, calls } = await fixture({ verifyOtp: async () => {
    if (used) return { data: { session: null, user: null }, error: { message: 'expired' } };
    used = true;
    return validResponse;
  } });
  await assert.rejects(() => accept(form()), error => error.path === redirectTarget);
  assert.equal((await accept(form())).kind, 'invalid');
  assert.equal(calls.filter(([op]) => op === 'update').length, 1);
});

test('real Supabase SDK retains the invite session only in memory and uses its bearer for update and local revoke (mock HTTP)', async () => {
  const calls = [];
  const now = Math.floor(Date.now() / 1000);
  const enc = obj => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const bearer = `${enc({ alg: 'HS256', typ: 'JWT' })}.${enc({ sub: user.id, role: 'authenticated', exp: now + 3600, aud: 'authenticated' })}.fixture`;
  const providerUser = { ...user, aud: 'authenticated', role: 'authenticated', email: 'fixture@example.com', app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() };
  const fakeFetch = async (input, init) => {
    const path = new URL(typeof input === 'string' ? input : input.url).pathname;
    const method = init?.method ?? 'GET';
    const headers = new Headers(init?.headers);
    calls.push([method, path, headers.get('authorization'), init?.body ? JSON.parse(init.body) : null]);
    if (path === '/auth/v1/verify') return Response.json({ access_token: bearer, refresh_token: 'fixture-refresh', token_type: 'bearer', expires_in: 3600, user: providerUser });
    if (path === '/auth/v1/user') return Response.json(providerUser);
    if (path === '/auth/v1/logout') return new Response(null, { status: 204 });
    throw new Error('Unexpected request');
  };
  const actions = await load('../server/actions/invitation.ts', {
    '@supabase/supabase-js': { createClient },
    '@tfk/validation': validation,
    'next/navigation': { redirect: path => { throw new Redirect(path); } },
    '../../features/auth/invitation': invitation,
    '../observability': { observedSupabaseFetch: fakeFetch },
  });
  await assert.rejects(() => actions.acceptInvitation(initial, form()), error => error.path === redirectTarget);
  const operations = calls.filter(([method, path]) => path === '/auth/v1/verify' || path === '/auth/v1/user' || path === '/auth/v1/logout');
  assert.equal(operations[0][0], 'POST');
  assert.equal(operations[0][3].token_hash, token);
  assert.equal(operations[0][3].type, 'invite');
  const update = operations.find(([method, path]) => method === 'PUT' && path === '/auth/v1/user');
  assert.equal(update[2], 'Bearer ' + bearer);
  assert.equal(update[3].password, strong);
  const logout = operations.find(([, path]) => path === '/auth/v1/logout');
  assert.equal(logout[2], 'Bearer ' + bearer);
});
