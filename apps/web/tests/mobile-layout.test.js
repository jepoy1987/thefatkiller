import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import ts from 'typescript';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<html><body></body></html>', { url: 'https://example.test/dashboard' });
globalThis.window = dom.window;
globalThis.document = dom.window.document;
globalThis.Node = dom.window.Node;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const React = await import('react');
const runtime = await import('react/jsx-runtime');
const { createRoot } = await import('react-dom/client');
const { default: clsx } = await import('clsx');

let currentPath = '/dashboard';
const anchor = props => React.createElement('a', props);
const readSource = path => readFile(new URL(path, import.meta.url), 'utf8');
async function loadTs(path, modules = {}) {
  const context = { exports: {}, window, document, Node, require: name => ({
    react: React, 'react/jsx-runtime': runtime, clsx: { clsx },
    'next/navigation': { usePathname: () => currentPath },
    'next/link': { default: anchor },
    './navigation-feedback': { NavigationLink: anchor },
    ...modules,
  }[name]) };
  vm.runInNewContext(ts.transpileModule(await readSource(path), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText, context);
  return context.exports;
}
const { MobileNavigation } = await loadTs('../components/layout/mobile-navigation.tsx');
const { SettingsShell } = await loadTs('../components/layout/settings-shell.tsx', {
  './app-shell': { AppShell: ({ children }) => React.createElement('main', null, children) },
  './pwa-install': { InstallAppControl: () => React.createElement('span', null, 'Install control') },
});
const { Input, Select } = await loadTs('../components/ui/form.tsx');
const { buttonStyles } = await loadTs('../components/ui/button.tsx');
const items = [
  { key: 'today', href: '/dashboard', label: 'Today', mark: 'T' },
  { key: 'progress', href: '/progress', label: 'Progress', mark: 'P' },
  { key: 'nutrition', href: '/nutrition', label: 'Nutrition', mark: 'N' },
  { key: 'check-ins', href: '/check-ins', label: 'Check-Ins', mark: 'C' },
  { key: 'training', href: '/training', label: 'Training', mark: 'T' },
  { key: 'glp1', href: '/glp1', label: 'GLP-1 Journal', mark: 'G' },
  { key: 'notifications', href: '/notifications', label: 'Notifications (7)', mark: '🔔' },
  { key: 'reports', href: '/reports', label: 'Reports', mark: 'R' },
  { key: 'insights', href: '/insights', label: 'Insights', mark: 'I' },
  { key: 'coaching', href: '/coaching', label: 'Coaching', mark: 'C' },
  { key: 'coach', href: '/coach', label: 'Coach Dashboard', mark: 'D' },
];
const links = root => [...root.querySelectorAll('a')].map(a => a.getAttribute('href'));
async function mount(t, element) {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const render = value => React.act(async () => root.render(value));
  await render(element);
  t.after(async () => { await React.act(async () => root.unmount()); container.remove(); });
  return { container, render };
}
async function click(el) {
  await React.act(async () => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true })));
}
const nav = (active = 'today', data = items) => React.createElement(MobileNavigation, { active, items: data });

test('mobile navigation presents four core tabs and retains all optional destinations', async t => {
  const { container } = await mount(t, nav());
  const primary = container.querySelector('nav[aria-label="Mobile primary"]');
  const more = container.querySelector('nav[aria-label="More destinations"]');
  const trigger = primary.querySelector('button');
  assert.deepEqual(links(primary), ['/dashboard', '/progress', '/nutrition', '/check-ins']);
  assert.equal(primary.querySelector('[aria-current=page]').getAttribute('href'), '/dashboard');
  assert.equal(trigger.type, 'button');
  assert.equal(trigger.getAttribute('aria-controls'), more.id);
  assert.equal(trigger.getAttribute('aria-expanded'), 'false');
  assert.equal(more.hidden, true);
  await click(trigger);
  assert.equal(more.hidden, false);
  assert.equal(trigger.getAttribute('aria-expanded'), 'true');
  assert.deepEqual(links(more), [...items.slice(4).map(item => item.href), '/settings/profile']);
  assert.equal(more.textContent.includes('Notifications (7)'), true);
  assert.equal(new Set(links(container)).size, links(container).length);
  await click(trigger);
  assert.equal(more.hidden, true);
});

test('mobile menu does not invent withheld entitlement destinations; settings is always reachable', async t => {
  const { container } = await mount(t, nav('settings', items.slice(0, 4)));
  const trigger = container.querySelector('button');
  const more = container.querySelector('nav[aria-label="More destinations"]');
  assert.match(trigger.getAttribute('aria-label'), /current section: Settings/);
  await click(trigger);
  assert.deepEqual(links(more), ['/settings/profile']);
  assert.equal(more.querySelector('[aria-current=page]').getAttribute('href'), '/settings/profile');
  assert.equal(container.querySelector('nav[aria-label="Mobile primary"] [aria-current]'), null);
});

test('More closes on Escape and returns focus to its trigger, on outside touch and route change', async t => {
  currentPath = '/dashboard';
  const { container, render } = await mount(t, nav());
  const trigger = container.querySelector('button');
  const more = container.querySelector('nav[aria-label="More destinations"]');
  await click(trigger);
  more.querySelector('a').focus();
  await React.act(async () => document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  assert.equal(document.activeElement, trigger);
  assert.equal(more.hidden, true);
  await click(trigger);
  await React.act(async () => document.body.dispatchEvent(new window.Event('pointerdown', { bubbles: true })));
  assert.equal(more.hidden, true);
  await click(trigger);
  currentPath = '/progress';
  await render(nav('progress'));
  assert.equal(more.hidden, true);
  assert.equal(container.querySelector('[aria-current=page]').getAttribute('href'), '/progress');
  currentPath = '/dashboard';
});

test('Settings keeps all links, prioritizes profile and places deletion last', async t => {
  const { container } = await mount(t, React.createElement(SettingsShell, { active: 'profile' }, React.createElement('p', null, 'Profile content')));
  const settings = container.querySelector('nav[aria-label="Settings"]');
  assert.deepEqual(links(settings), ['/settings/profile', '/settings/goals', '/settings/notifications', '/settings/billing', '/settings/account']);
  assert.equal(settings.querySelector('[aria-current=page]').getAttribute('href'), '/settings/profile');
  assert.ok(settings.className.includes('grid-cols-2'));
  assert.ok(!settings.className.includes('overflow-x-auto'));
  assert.match(settings.querySelector('a:last-child').textContent, /Delete account/);
});

test('shared controls use mobile 16px text and at least 44px small-button height', async t => {
  const { container } = await mount(t, React.createElement(React.Fragment, null, React.createElement(Input, { type: 'email' }), React.createElement(Select, null, React.createElement('option', null, 'Option'))));
  for (const control of container.querySelectorAll('input, select')) {
    assert.ok(control.classList.contains('text-base'));
    assert.ok(control.classList.contains('h-11'));
  }
  assert.match(buttonStyles({ size: 'sm' }), /\bmin-h-11\b/);
  const css = await readSource('../app/globals.css');
  assert.match(css, /input:not\(\[type="hidden"\]\)[^{}]*select, textarea\s*\{\s*font-size: 1rem/);
});

test('viewport and layout provide safe areas, dynamic-height fallback and bottom-tab clearance', async () => {
  const css = await readSource('../app/globals.css');
  const root = await readSource('../app/layout.tsx');
  const shell = await readSource('../components/layout/app-shell.tsx');
  assert.match(root, /viewportFit: 'cover'/);
  assert.doesNotMatch(root, /maximumScale|userScalable/);
  for (const edge of ['top', 'bottom', 'left', 'right']) assert.ok(css.includes(`env(safe-area-inset-${edge}, 0px)`));
  assert.match(css, /100dvh/);
  assert.match(css, /\.tfk-mobile-content\s*\{\s*padding-bottom: calc\(var\(--tfk-mobile-nav-height\)/);
  assert.match(css, /scroll-padding-bottom:/);
  assert.match(css, /\.tfk-mobile-nav-row \{ min-height: var\(--tfk-mobile-nav-height\)/);
  assert.match(shell, /<MobileNavigation active=\{active\} items=\{items\}/);
  assert.match(shell, /tfk-mobile-content/);
  assert.match(shell, /lg:fixed/);
});

function hslRgb([h, s, l]) {
  s /= 100; l /= 100;
  const a = s * Math.min(l, 1 - l);
  const f = n => { const k = (n + h / 30) % 12; return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
  return [f(0), f(8), f(4)];
}
function contrast(x, y) {
  const luminance = rgb => rgb.reduce((sum, v, i) => sum + (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4) * [0.2126, 0.7152, 0.0722][i], 0);
  const [lo, hi] = [luminance(x), luminance(y)].sort((a, b) => a - b);
  return (hi + 0.05) / (lo + 0.05);
}
test('brand ink and CTA labels meet 4.5:1 contrast, including hover and active mobile navigation', async () => {
  const css = await readSource('../app/globals.css');
  const color = name => hslRgb(css.match(new RegExp(`--${name}: ([0-9.]+) ([0-9.]+)% ([0-9.]+)%;`)).slice(1).map(Number));
  const primary = color('primary');
  const ink = color('primary-ink');
  const label = color('primary-foreground');
  for (const name of ['card', 'background', 'muted']) {
    assert.ok(contrast(ink, color(name)) >= 4.5, name);
    assert.ok(contrast(color('muted-foreground'), color(name)) >= 4.5, `muted foreground on ${name}`);
    const hover = primary.map((channel, i) => channel * 0.9 + color(name)[i] * 0.1);
    assert.ok(contrast(hover, label) >= 4.5, `CTA hover on ${name}`);
  }
  assert.ok(contrast(primary, label) >= 4.5, 'CTA label');
  assert.deepEqual(primary.map(v => Math.round(v * 255)), [200, 250, 36]);
  assert.deepEqual(ink.map(v => Math.round(v * 255)), [72, 96, 0]);
  assert.ok(css.includes('.text-primary { color: hsl(var(--primary-ink)); }'));
  assert.ok(css.includes(':is(input, select, textarea):focus-visible'));
});
