import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { JSDOM } from 'jsdom';

const require = createRequire(import.meta.url);
const eslintRequire = createRequire(require.resolve('eslint/package.json'));
const minimatchRequire = createRequire(eslintRequire.resolve('minimatch/package.json'));
const jsdomRequire = createRequire(require.resolve('jsdom/package.json'));

function manifestFor(req, name) {
  let dir = path.dirname(req.resolve(name));
  while (dir !== path.dirname(dir)) {
    const manifest = path.join(dir, 'package.json');
    if (fs.existsSync(manifest)) {
      const pkg = JSON.parse(fs.readFileSync(manifest, 'utf8'));
      if (pkg.name === name) return pkg;
    }
    dir = path.dirname(dir);
  }
  throw new Error('Missing actual package manifest: ' + name);
}

test('ESLint parent retains callable minimatch and compatible patched brace expansion', () => {
  const minimatch = eslintRequire('minimatch');
  const expand = minimatchRequire('brace-expansion');
  assert.equal(manifestFor(eslintRequire, 'minimatch').version, '3.1.5');
  assert.equal(manifestFor(minimatchRequire, 'brace-expansion').version, '1.1.21');
  assert.equal(typeof expand, 'function');
  assert.deepEqual(expand('apps/{web,website}/**/*.{js,ts}'), [
    'apps/web/**/*.js', 'apps/web/**/*.ts', 'apps/website/**/*.js', 'apps/website/**/*.ts',
  ]);
  assert.equal(minimatch('apps/web/app/page.ts', 'apps/{web,website}/**/*.{js,ts}'), true);
  assert.equal(minimatch('apps/mobile/app/page.ts', 'apps/{web,website}/**/*.{js,ts}'), false);
});

test('DOM test parent resolves supported parser and pinned WebSocket version', async () => {
  assert.equal(manifestFor(require, 'jsdom').version, '27.4.0');
  assert.equal(manifestFor(jsdomRequire, 'parse5').version, '8.1.1');
  assert.equal(manifestFor(jsdomRequire, 'ws').version, '8.23.4');
  const parse5 = jsdomRequire('parse5');
  assert.equal(typeof parse5.parse, 'function');
  assert.equal(typeof parse5.parseFragment, 'function');
  const fragment = parse5.parseFragment('<table><tr><td>Hello &amp; goodbye</td></tr></table>');
  const html = parse5.serialize(fragment);
  assert.match(html, /<tbody><tr><td>Hello &amp; goodbye<\/td><\/tr><\/tbody>/);
});

test('upgraded DOM supports form events, selectors, table parsing and browser URL behavior', () => {
  const dom = new JSDOM('<!doctype html><form id="f"><label for="email">Email</label><input id="email" name="email" required/><button>Continue</button></form><table><tr><td>content</td></tr></table>', { url: 'http://127.0.0.1:3001/login' });
  try {
    const {document, Event, FormData, URL} = dom.window;
    const input = document.querySelector('#f input:required');
    assert.equal(input.labels[0].textContent, 'Email');
    assert.equal(input.validity.valueMissing, true);
    input.value = 'synthetic@example.test';
    let value;
    const form = document.querySelector('form');
    form.addEventListener('submit', event => {
      event.preventDefault();
      value = new FormData(form).get('email');
    });
    const event = new Event('submit', {bubbles:true,cancelable:true});
    assert.equal(form.dispatchEvent(event), false);
    assert.equal(value, 'synthetic@example.test');
    assert.equal(document.querySelector('table > tbody > tr > td').textContent, 'content');
    assert.equal(new URL('/auth/callback', dom.window.location.href).origin, 'http://127.0.0.1:3001');
  } finally { dom.window.close(); }
});
