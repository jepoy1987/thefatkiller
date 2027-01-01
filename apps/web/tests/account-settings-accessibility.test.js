import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');

test('standalone account deletion has a heading with an explicit confirmation label', () => {
  const shell = read('../components/layout/settings-shell.tsx');
  const page = read('../app/settings/account/page.tsx');
  assert.equal((shell.match(/<h1\b/g) || []).length, 1);
  assert.match(shell, /<h1\b[^>]*>Settings<\/h1>/);
  assert.equal((page.match(/<h1\b/g) || []).length, 1);
  assert.match(page, /<h1\b[^>]*>Delete account<\/h1>/);
  assert.doesNotMatch(page, /<SettingsShell|<AppShell/);
  assert.match(page, /<label htmlFor="delete-confirmation">Type DELETE MY ACCOUNT to confirm<\/label>/);
  assert.match(page, /<input id="delete-confirmation" name="confirmation" required pattern="DELETE MY ACCOUNT"/);
  assert.match(page, /<form action=\{requestAccountDeletion\}/);
});
