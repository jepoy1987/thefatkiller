import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import ts from 'typescript';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<html><body></body></html>', { url: 'http://localhost/nutrition' });
globalThis.window = dom.window;
globalThis.document = dom.window.document;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const React = await import('react');
const runtime = await import('react/jsx-runtime');
const { createRoot } = await import('react-dom/client');
const navigations = [];
let timer;
const context = {
  exports: {},
  require: name => ({ react: React, 'react/jsx-runtime': runtime, '../ui/button': { buttonStyles: () => 'button' } }[name]),
  FormData: dom.window.FormData,
  window: { location: { replace: href => navigations.push(href) } },
  setTimeout: callback => { timer = callback; return 1; },
  clearTimeout: () => { timer = undefined; }
};
vm.runInNewContext(ts.transpileModule(await readFile(new URL('../components/forms/confirmed-mutation-form.tsx', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX }
}).outputText, context);
const { ConfirmedMutationForm } = context.exports;

async function mount(action) {
  navigations.length = 0;
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  await React.act(async () => root.render(React.createElement(ConfirmedMutationForm, {
    action, fallbackAction: () => {}, recoveryHref: '/nutrition?date=2026-12-22',
    label: 'Add water', pendingLabel: 'Adding water…'
  }, React.createElement('input', { name: 'request_key', defaultValue: 'synthetic-key' }),
     React.createElement('input', { name: 'amount', defaultValue: '250' }))));
  return {
    container, button: container.querySelector('button'),
    submit: () => container.querySelector('form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })),
    async close() { await React.act(async () => root.unmount()); container.remove(); }
  };
}

test('confirmed save navigates once with the original request key and blocks duplicate submits', async () => {
  let resolve;
  const calls = [];
  const ui = await mount(data => { calls.push([...data]); return new Promise(r => { resolve = r; }); });
  React.act(() => { ui.submit(); ui.submit(); });
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], [['request_key', 'synthetic-key'], ['amount', '250']]);
  assert.equal(ui.button.disabled, true);
  assert.equal(ui.button.textContent, 'Adding water…');
  await React.act(async () => resolve({ ok: true, href: '/nutrition?date=2026-12-22&message=Water%20added.' }));
  assert.deepEqual(navigations, ['/nutrition?date=2026-12-22&message=Water%20added.']);
  assert.equal(ui.button.textContent, 'Saved. Refreshing…');
  await ui.close();
});

test('known validation or write failure shows error and allows retry without clearing fields', async () => {
  let calls = 0;
  const ui = await mount(async () => { calls++; return { ok: false, message: 'Invalid water amount.' }; });
  await React.act(async () => ui.submit());
  assert.equal(ui.container.querySelector('[role=alert]').textContent, 'Invalid water amount.');
  assert.equal(ui.button.disabled, false);
  assert.equal(ui.container.querySelector('[name=amount]').value, '250');
  await React.act(async () => ui.submit());
  assert.equal(calls, 2);
  assert.deepEqual(navigations, []);
  await ui.close();
});

test('slow or lost confirmation provides a read-only recovery link and never retries automatically', async () => {
  let reject;
  let calls = 0;
  const ui = await mount(() => { calls++; return new Promise((_, r) => { reject = r; }); });
  React.act(() => ui.submit());
  React.act(() => timer());
  assert.equal(ui.container.querySelector('[role=status] a').getAttribute('href'), '/nutrition?date=2026-12-22');
  assert.equal(ui.button.disabled, true);
  await React.act(async () => reject(new Error('network failure')));
  assert.equal(ui.button.textContent, 'Confirmation unavailable');
  assert.match(ui.container.querySelector('[role=status]').textContent, /Do not submit again/);
  React.act(() => ui.submit());
  assert.equal(calls, 1);
  assert.deepEqual(navigations, []);
  await ui.close();
});

test('late confirmed result still navigates after recovery appears', async () => {
  let resolve;
  const ui = await mount(() => new Promise(r => { resolve = r; }));
  React.act(() => ui.submit());
  React.act(() => timer());
  await React.act(async () => resolve({ ok: true, href: '/check-ins?message=Daily%20check-in%20saved.' }));
  assert.deepEqual(navigations, ['/check-ins?message=Daily%20check-in%20saved.']);
  await ui.close();
});

test('explicit uncertain write response keeps form locked and offers recovery without retry', async () => {
  let calls = 0;
  const ui = await mount(async () => {
    calls++;
    return { ok: false, uncertain: true, message: 'The write could not be confirmed.' };
  });
  await React.act(async () => ui.submit());
  assert.equal(ui.button.disabled, true);
  assert.equal(ui.button.textContent, 'Confirmation unavailable');
  assert.equal(ui.container.querySelector('[role=alert]').textContent, 'The write could not be confirmed.');
  assert.equal(ui.container.querySelector('[role=status] a').getAttribute('href'), '/nutrition?date=2026-12-22');
  assert.equal(ui.container.querySelector('[name=amount]').value, '250');
  React.act(() => ui.submit());
  assert.equal(calls, 1);
  assert.deepEqual(navigations, []);
  await ui.close();
});
