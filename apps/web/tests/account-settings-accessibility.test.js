import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');

test('account deletion stays under the settings page heading with an explicit confirmation label', () => {
  const shell = read('../components/layout/settings-shell.tsx');
  const page = read('../app/settings/account/page.tsx');
  assert.equal((shell.match(/<h1\b/g) || []).length, 1);
  assert.match(shell, /<h1\b[^>]*>Settings<\/h1>/);
  assert.doesNotMatch(page, /<h1\b/);
  assert.match(page, /<h2\b[^>]*>Delete account<\/h2>/);
  assert.match(page, /<label htmlFor="delete-confirmation">Type DELETE MY ACCOUNT to confirm<\/label>/);
  assert.match(page, /<input id="delete-confirmation" name="confirmation" required pattern="DELETE MY ACCOUNT"/);
  assert.match(page, /<form action=\{requestAccountDeletion\}/);
});
