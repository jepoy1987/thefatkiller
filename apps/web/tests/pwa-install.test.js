import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import ts from 'typescript';
import { JSDOM } from 'jsdom';
import sharp from 'sharp';

const dom = new JSDOM('<html><body></body></html>', { url: 'https://example.test/login' });
globalThis.window = dom.window;
globalThis.document = dom.window.document;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const React = await import('react');
const runtime = await import('react/jsx-runtime');
const { createRoot } = await import('react-dom/client');

async function loadTs(path) {
  const source = await readFile(new URL(path, import.meta.url), 'utf8');
  const context = { exports: {}, window, require: name => ({ react: React, 'react/jsx-runtime': runtime })[name] };
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText, context);
  return context.exports;
}

const { PwaInstallProvider, InstallAppControl } = await loadTs('../components/layout/pwa-install.tsx');
const { default: manifest } = await loadTs('../app/manifest.ts');
const { metadata, viewport } = await loadTs('../app/layout.tsx');

function mockMedia(standalone = false) {
  const listeners = new Set();
  window.matchMedia = query => {
    assert.equal(query, '(display-mode: standalone)');
    return { matches: standalone, addEventListener: (_, fn) => listeners.add(fn), removeEventListener: (_, fn) => listeners.delete(fn) };
  };
  return listeners;
}

async function mount(t, { standalone = false, ios = false } = {}) {
  const listeners = mockMedia(standalone);
  Object.defineProperty(window.navigator, 'standalone', { configurable: true, value: ios });
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const render = async (showControl = true) => React.act(async () => root.render(React.createElement(PwaInstallProvider, null, showControl ? React.createElement(InstallAppControl) : React.createElement('p', null, 'Dashboard'))));
  await render();
  t.after(async () => {
    await React.act(async () => root.unmount());
    container.remove();
    delete window.navigator.standalone;
    assert.equal(listeners.size, 0);
  });
  return { container, render, button: () => container.querySelector('button'), instructions: () => container.querySelector('[id]') };
}

async function click(button) {
  await React.act(async () => button.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true })));
}

function promptEvent({ outcome = 'accepted', fail = false } = {}) {
  const event = new window.Event('beforeinstallprompt', { cancelable: true });
  let calls = 0;
  event.prompt = async () => { calls++; if (fail) throw new Error('Browser declined installation'); };
  event.userChoice = Promise.resolve({ outcome });
  return { event, calls: () => calls };
}

test('manifest is same-origin, standalone, and declares standard and maskable icons', async () => {
  const data = manifest();
  assert.equal(data.id, '/');
  assert.equal(data.start_url, '/');
  assert.equal(data.scope, '/');
  assert.equal(data.display, 'standalone');
  assert.equal(data.name, 'The Fat Killer');
  assert.equal(data.prefer_related_applications, false);
  assert.equal(metadata.appleWebApp.capable, true);
  assert.equal(metadata.other['apple-mobile-web-app-capable'], 'yes');
  assert.equal(metadata.icons.apple[0].url, '/icons/apple-touch-icon.png');
  assert.equal(viewport.themeColor, data.theme_color);
  assert.equal(data.theme_color, '#c8fa24');
  assert.equal(data.background_color, '#fafaf5');
  assert.equal(metadata.description, data.description);
  assert.equal(data.icons.length, 3);
  assert.equal(data.icons.filter(icon => icon.purpose === 'maskable').length, 1);
  for (const icon of [...data.icons, { src: '/icons/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }]) {
    assert.match(icon.src, /^\/icons\/[a-z0-9-]+\.png$/);
    const bytes = await readFile(new URL(`../public${icon.src}`, import.meta.url));
    assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    assert.equal(`${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}`, icon.sizes);
    assert.equal(icon.type, 'image/png');
    const pixels = await sharp(bytes).removeAlpha().raw().toBuffer();
    assert.deepEqual([...pixels.subarray(0, 3)], [200, 250, 36]);
    let ink = 0;
    for (let i = 0; i < pixels.length; i += 3) {
      if (pixels[i] === 21 && pixels[i + 1] === 21 && pixels[i + 2] === 21) ink++;
    }
    assert.ok(ink > 100, 'icon retains the dark brand glyph');
  }
});

test('manual installation guidance is accessible and toggled only on request', async t => {
  const ui = await mount(t);
  assert.equal(ui.button().type, 'button');
  assert.equal(ui.button().getAttribute('aria-expanded'), 'false');
  assert.equal(ui.instructions().hidden, true);
  assert.equal(ui.button().getAttribute('aria-controls'), ui.instructions().id);
  await click(ui.button());
  assert.equal(ui.button().getAttribute('aria-expanded'), 'true');
  assert.equal(ui.instructions().hidden, false);
  for (const text of ['iPhone or iPad', 'Android', 'Computer', 'internet connection']) assert.ok(ui.instructions().textContent.includes(text));
  await click(ui.button());
  assert.equal(ui.instructions().hidden, true);
});

test('native prompt is retained across route transitions and invoked only by a user click', async t => {
  const ui = await mount(t);
  await ui.render(false);
  const prompt = promptEvent();
  await React.act(async () => window.dispatchEvent(prompt.event));
  assert.equal(prompt.event.defaultPrevented, true);
  assert.equal(prompt.calls(), 0);
  await ui.render();
  await click(ui.button());
  assert.equal(prompt.calls(), 1);
  assert.equal(ui.instructions().hidden, true);
  await click(ui.button());
  assert.equal(prompt.calls(), 1, 'the same browser prompt must never be used twice');
  assert.equal(ui.instructions().hidden, false);
  await React.act(async () => window.dispatchEvent(new window.Event('appinstalled')));
  assert.equal(ui.button(), null);
});

test('dismissed browser prompt falls back to manual installation guidance', async t => {
  const ui = await mount(t);
  const prompt = promptEvent({ outcome: 'dismissed' });
  await React.act(async () => window.dispatchEvent(prompt.event));
  await click(ui.button());
  assert.equal(prompt.calls(), 1);
  assert.equal(ui.instructions().hidden, false);
});

test('rejected native prompt falls back without mutating application state', async t => {
  const ui = await mount(t);
  const prompt = promptEvent({ fail: true });
  await React.act(async () => window.dispatchEvent(prompt.event));
  await click(ui.button());
  assert.equal(ui.instructions().hidden, false);
  assert.equal(ui.button().disabled, false);
});

test('install control is omitted in installed standalone display mode', async t => {
  const ui = await mount(t, { standalone: true });
  assert.equal(ui.button(), null);
});

test('install control is omitted in iOS standalone mode', async t => {
  const ui = await mount(t, { ios: true });
  assert.equal(ui.button(), null);
});
