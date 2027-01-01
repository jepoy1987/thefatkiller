import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<html><body></body></html>', { url: 'https://staging.example/auth/invite' });
globalThis.window = dom.window;
globalThis.document = dom.window.document;
globalThis.FormData = dom.window.FormData;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const React = await import('react');
const runtime = await import('react/jsx-runtime');
const { createRoot } = await import('react-dom/client');
const h = React.createElement;
const calls = [];
async function load(path, imports) {
  const context = { exports: {}, window, URLSearchParams, require: name => {
    if (name in imports) return imports[name];
    throw new Error(`Unexpected import ${name}`);
  } };
  vm.runInNewContext(ts.transpileModule(await readFile(new URL(path, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  }).outputText, context);
  return context.exports;
}
const invitation = await load('../features/auth/invitation.ts', {});
const { InviteForm } = await load('../app/auth/invite/invite-form.tsx', {
  react: React, 'react/jsx-runtime': runtime,
  'next/link': { default: ({ children, ...props }) => h('a', props, children) },
  '../../../components/forms/submit-button': { SubmitButton: ({ children }) => h('button', { type: 'submit' }, children) },
  '../../../components/ui/alert': { Alert: ({ children }) => h('div', { role: 'alert' }, children) },
  '../../../components/ui/form': {
    FormField: ({ id, label, children }) => h('div', null, h('label', { htmlFor: id }, label), children),
    Input: (props) => h('input', props),
  },
  '../../../features/auth/invitation': invitation,
  '../../../server/actions/invitation': { acceptInvitation: async (_previous, data) => {
    calls.push([...data]);
    return { kind: 'invalid', message: 'Invitation expired.' };
  } },
});

const token = 'b'.repeat(64);
async function mount(path) {
  window.history.replaceState(null, '', path);
  calls.length = 0;
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  await React.act(async () => root.render(h(React.StrictMode, null, h(InviteForm))));
  return { container, async close() { await React.act(async () => root.unmount()); container.remove(); } };
}

test('strict-mode initialization clears the credential from history without consuming it, form remains usable', async () => {
  const ui = await mount('/auth/invite#token_hash=' + token);
  try {
    assert.equal(window.location.href, 'https://staging.example/auth/invite');
    assert.equal(calls.length, 0);
    const form = ui.container.querySelector('form');
    assert.equal(form.querySelector('[name=token_hash]').value, token);
    assert.equal(form.querySelector('[name=password]').autocomplete, 'new-password');
    assert.equal(form.querySelector('[name=confirm_password]').type, 'password');
    assert.equal(form.querySelector('button').textContent, 'Accept invitation');
    form.querySelector('[name=password]').value = 'Fixture-password1!';
    form.querySelector('[name=confirm_password]').value = 'Fixture-password1!';
    await React.act(async () => form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })));
    assert.equal(calls.length, 1);
    assert.equal(ui.container.querySelector('[name=token_hash]'), null);
    assert.equal(ui.container.querySelector('[role=alert]').textContent, 'Invitation expired.');
    assert.equal(ui.container.querySelector('a').getAttribute('href'), '/forgot-password');
  } finally { await ui.close(); }
});

test('discard old implicit access tokens and query-string credentials without submitting Auth', async () => {
  for (const url of ['/auth/invite?token_hash=' + token, '/auth/invite#access_token=' + token + '&refresh_token=' + token, '/auth/invite']) {
    const ui = await mount(url);
    try {
      assert.equal(window.location.href, 'https://staging.example/auth/invite');
      assert.equal(ui.container.querySelector('form'), null);
      assert.equal(calls.length, 0);
      assert.equal(ui.container.querySelector('a').getAttribute('href'), '/forgot-password');
    } finally { await ui.close(); }
  }
});
