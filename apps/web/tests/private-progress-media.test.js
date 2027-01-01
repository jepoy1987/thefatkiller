import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const owner = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const path = owner + '/cccccccc-cccc-4ccc-8ccc-cccccccccccc.jpg';
const photo = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' });
const source = ts.transpileModule(await readFile(new URL('../app/api/progress-photo/[id]/route.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

function fixture(overrides = {}) {
  const calls = [];
  let lookups = 0;
  const client = {
    auth: { getUser: async () => ({ data: { user: overrides.noUser ? null : { id: owner } }, error: overrides.authError }) },
    from(table) {
      calls.push(['from', table]);
      return {
        select(column) { calls.push(['select', column]); return this; },
        eq(column, value) { calls.push(['eq', column, value]); return this; },
        async maybeSingle() {
          lookups++;
          return { data: overrides.missing || (lookups === 2 && overrides.revoked) ? null : { storage_path: overrides.path ?? path },
            error: overrides.lookupError };
        },
      };
    },
    storage: { from(bucket) { calls.push(['bucket', bucket]); return { async download(p) {
      calls.push(['download', p]);
      if (overrides.throwDownload) throw new Error('private detail');
      return { data: overrides.blob ?? photo, error: overrides.downloadError };
    } }; } },
  };
  const context = { exports: {}, Response, require(name) {
    // Test-only adapter mock exercises the retained media implementation.
    if (name === '../../../../features/safety/release-boundary') return { legacyFeatureAvailable: () => !overrides.releaseClosed };
    assert.equal(name, '../../../../lib/supabase/server');
    return { createClient: async () => { calls.push(['client']); return client; } };
  } };
  vm.runInNewContext(source, context);
  const get = (value = id) => context.exports.GET(new Request('http://localhost/api/progress-photo/' + value), { params: Promise.resolve({ id: value }) });
  return { calls, get, config: context.exports };
}
test('active user gets exactly the private image, never a bearer link or shared cache', async () => {
  const f = fixture();
  const r = await f.get();
  assert.equal(f.config.dynamic, 'force-dynamic');
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'image/jpeg');
  assert.equal(r.headers.get('cache-control'), 'private, no-store, max-age=0');
  assert.equal(r.headers.get('cross-origin-resource-policy'), 'same-origin');
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(r.headers.get('location'), null);
  assert.deepEqual([...new Uint8Array(await r.arrayBuffer())], [1, 2, 3]);
  assert.equal(f.calls.filter(c => c[0] === 'from').length, 2);
  assert.deepEqual(f.calls.filter(c => c[0] === 'eq'), [['eq','id',id],['eq','user_id',owner],['eq','id',id],['eq','user_id',owner]]);
  assert.deepEqual(f.calls.filter(c => c[0] === 'download'), [['download',path]]);
});
for (const [label,overrides,value,downloaded] of [
  ['invalid UUID', {}, 'bad/path', false],
  ['anonymous', { noUser: true }, id, false],
  ['auth error', { authError: true }, id, false],
  ['other owner or deleted reference', { missing: true }, id, false],
  ['metadata lookup error', { lookupError: true }, id, false],
  ['cross-owner path', { path: id + '/photo.jpg' }, id, false],
  ['traversal', { path: owner + '/../photo.jpg' }, id, false],
  ['encoded traversal', { path: owner + '/%2e%2e/photo.jpg' }, id, false],
  ['signed query injection', { path: owner + '/photo.jpg?token=x' }, id, false],
  ['storage denial', { downloadError: true }, id, true],
  ['thrown error', { throwDownload: true }, id, true],
  ['account deleted during fetch', { revoked: true }, id, true],
  ['unsupported content', { blob: new Blob(['<svg/>'], { type: 'image/svg+xml' }) }, id, true],
  ['empty blob', { blob: new Blob([], { type: 'image/jpeg' }) }, id, true],
  ['oversized blob', { blob: new Blob([new Uint8Array(10*1024*1024+1)], { type: 'image/jpeg' }) }, id, true],
]) test('private media denies ' + label, async () => {
  const f = fixture(overrides);
  const r = await f.get(value);
  assert.equal(r.status, 404);
  assert.equal(r.headers.get('cache-control'), 'private, no-store, max-age=0');
  assert.equal(await r.text(), '');
  assert.equal(f.calls.some(c => c[0] === 'download'), downloaded);
});

test('tracking-only release denies the media route before creating a client', async () => {
  const f = fixture({ releaseClosed: true });
  const r = await f.get();
  assert.equal(r.status, 404);
  assert.deepEqual(f.calls, []);
});
