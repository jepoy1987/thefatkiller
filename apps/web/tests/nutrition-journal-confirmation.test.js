import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as validation from '@tfk/validation';
import * as api from '@tfk/api';

const id = '12345678-1234-4234-8234-123456789abc';
const userId = 'synthetic-user';
const food = { id, name: 'Synthetic food', brand: null, serving_size: 1, serving_unit: 'serving', calories: 20, protein_g: 1, carbs_g: 3, fat_g: 0, fiber_g: null };
const date = '2026-12-22';
const common = { date, timezone: 'UTC', logged_at: date + 'T10:00', request_key: 'synthetic-key', name: 'Synthetic', meal_type: 'lunch', servings: '2', ...Object.fromEntries(['calories', 'protein_g', 'carbs_g', 'fat_g'].map(k => [k, '1'])), serving_size: '1', serving_unit: 'serving', food_id: id };
function form(values = {}) {
  const data = new FormData();
  for (const [key, value] of Object.entries({ ...common, ...values })) data.append(key, value);
  return data;
}
const plain = value => JSON.parse(JSON.stringify(value));
function load(relative, imports) {
  const exports = {};
  const source = readFileSync(new URL(relative, import.meta.url), 'utf8');
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, {
    exports, require: name => {
      if (!(name in imports)) throw new Error('Unmocked import: ' + name);
      return imports[name];
    }
  });
  return exports;
}
function harness({ allowed = true, errors = {} } = {}) {
  const calls = [], revalidated = [], auth = [];
  function result(table, op, filters, values) {
    calls.push(plain({ table, op, filters, values }));
    const error = errors[table + ':' + op];
    if (error) return { error, data: null };
    return { error: null, data: op === 'select' ? (table === 'foods' ? (filters.in ? [food] : food) : { ...food, servings: 1 }) : table === 'saved_meals' ? { id } : null };
  }
  const supabase = {
    from(table) {
      let op = 'select', filters = {}, values;
      const q = {
        select() { return q; }, single() { return q; },
        eq(key, value) { filters[key] = value; return q; },
        in(key, value) { filters.in = [key, value]; return q; },
        insert(value) { op = 'insert'; values = value; return q; },
        update(value) { op = 'update'; values = value; return q; },
        delete() { op = 'delete'; return q; },
        then(resolve, reject) { return Promise.resolve(result(table, op, filters, values)).then(resolve, reject); }
      };
      return q;
    },
    rpc(name, args) { return Promise.resolve(result(name, 'rpc', {}, args)); }
  };
  class Redirect extends Error {}
  const redirect = href => { throw new Redirect(href); };
  const imports = {
    '@tfk/validation': validation, '@tfk/api': api,
    'next/cache': { revalidatePath: path => revalidated.push(path) },
    'next/navigation': { redirect }, '../../lib/data/client': { createClient: async () => supabase },
    '../../lib/data/session': { requireUser: async client => { assert.equal(client, supabase); auth.push('user'); return { id: userId }; } },
    '../../lib/data/glp1': { requireGLP1Access: async client => { assert.equal(client, supabase); auth.push('journal'); return { allowed, user: { id: userId } }; } },
    './form': { formValue: (data, key) => String(data.get(key) ?? '').trim(), redirectWithError: (path, message) => redirect(path + '?error=' + encodeURIComponent(message)) },
    '../../lib/mutation-feedback': load('../lib/mutation-feedback.ts', {})
  };
  return { nutrition: load('../server/actions/nutrition.ts', imports), journal: load('../server/actions/glp1.ts', imports), calls, auth, revalidated, Redirect };
}
const scenarios = [
  ['nutrition', 'confirmCreateFood', 'createFood', {}, 'Food saved.', ['foods:insert']],
  ['nutrition', 'confirmLogFood', 'logFood', {}, 'Food logged.', ['foods:select','replay_safe_mutation:rpc']],
  ['nutrition', 'confirmQuickAddFood', 'quickAddFood', {}, 'Food logged.', ['replay_safe_mutation:rpc']],
  ['nutrition', 'confirmUpdateFoodLog', 'updateFoodLog', { id }, 'Food updated.', ['food_logs:select','food_logs:update']],
  ['nutrition', 'confirmCreateSavedMeal', 'createSavedMeal', { food_ids: id }, 'Meal saved.', ['foods:select','saved_meals:insert','saved_meal_items:insert']],
  ['nutrition', 'confirmLogSavedMeal', 'logSavedMeal', { id }, 'Meal logged.', ['replay_safe_mutation:rpc']],
  ['nutrition', 'confirmUpdateSavedMeal', 'updateSavedMeal', { id }, 'Meal updated.', ['saved_meals:update']],
  ['journal', 'confirmMedicationProfile', 'saveMedicationProfile', { medication_name: 'other', custom_medication_name: 'Synthetic fixture' }, 'Medication profile saved.', ['glp1_medication_profiles:insert']],
  ['journal', 'confirmMedicationProfile', 'saveMedicationProfile', { id, medication_name: 'other', custom_medication_name: 'Synthetic fixture' }, 'Medication profile saved.', ['glp1_medication_profiles:update']],
  ['journal', 'confirmDoseLog', 'saveDoseLog', { medication_profile_id: id, event_type: 'missed', taken_at: date + 'T10:00' }, 'Medication entry saved.', ['glp1_dose_logs:insert']],
  ['journal', 'confirmDoseLog', 'saveDoseLog', { id, medication_profile_id: id, event_type: 'missed', taken_at: date + 'T10:00' }, 'Medication entry updated.', ['glp1_dose_logs:update']],
  ['journal', 'confirmSymptomLog', 'saveSymptomLog', {}, 'Symptom entry saved.', ['glp1_symptom_logs:insert']]
];
for (const [domain, confirm, fallback, values, message, ops] of scenarios) {
  test(confirm + ' ' + message + ' returns explicit confirmation and preserves fallback write path', async () => {
    const h = harness();
    const href = domain === 'nutrition' ? '/nutrition?date=' + date + '&message=' : '/glp1?message=';
    const result = await h[domain][confirm](form(values));
    assert.deepEqual(plain(result), { ok: true, href: href + encodeURIComponent(message) });
    assert.deepEqual(h.calls.map(c => c.table + ':' + c.op), ops);
    assert.ok(h.auth.length);
    assert.equal(h.revalidated.length, 0);
    for (const c of h.calls.filter(c => c.op === 'rpc')) assert.equal(c.values.p_key, 'synthetic-key');
    const writes = plain(h.calls);
    h.calls.length = 0;
    await assert.rejects(h[domain][fallback](form(values)), e => e instanceof h.Redirect && e.message === result.href);
    assert.deepEqual(plain(h.calls), writes);
    assert.deepEqual(h.revalidated, [domain === 'nutrition' ? '/nutrition' : '/glp1', '/dashboard']);
  });
}
test('invalid form and denied journal entitlement never write', async () => {
  const h = harness({ allowed: false });
  const validationResult = await h.nutrition.confirmCreateFood(form({ name: '' }));
  const accessResult = await h.journal.confirmDoseLog(form({ medication_profile_id: id, event_type: 'missed', taken_at: date + 'T10:00' }));
  assert.equal(validationResult.ok, false);
  assert.equal(accessResult.ok, false);
  assert.match(accessResult.message, /not included/);
  assert.deepEqual(h.calls, []);
  assert.deepEqual(h.auth, ['journal']);
  await assert.rejects(h.nutrition.createFood(form({ name: '' })), e => e instanceof h.Redirect && new URL(e.message, 'https://example.test').searchParams.get('error') !== null && new URL(e.message, 'https://example.test').searchParams.get('date') === date);
});
test('known DB rejection allows correction, unknown write results do not invite retry', async () => {
  const known = harness({ errors: { 'foods:insert': { code: '23514' } } });
  const unknown = harness({ errors: { 'foods:insert': { code: 'PGRST000' } } });
  assert.deepEqual(plain(await known.nutrition.confirmCreateFood(form())), { ok: false, message: 'Food could not be saved.' });
  const result = await unknown.nutrition.confirmCreateFood(form());
  assert.equal(result.ok, false);
  assert.equal(result.uncertain, true);
  assert.equal(unknown.calls.length, 1);
});
test('saved meal item failure still attempts original cleanup; cleanup failure is uncertain', async () => {
  const errors = { 'saved_meal_items:insert': { code: '23514' } };
  const h = harness({ errors });
  assert.deepEqual(plain(await h.nutrition.confirmCreateSavedMeal(form({ food_ids: id }))), { ok: false, message: 'Meal items could not be saved.' });
  assert.deepEqual(h.calls.map(c => c.table + ':' + c.op), ['foods:select','saved_meals:insert','saved_meal_items:insert','saved_meals:delete']);
  const uncertain = harness({ errors: { ...errors, 'saved_meals:delete': { code: 'PGRST000' } } });
  assert.equal((await uncertain.nutrition.confirmCreateSavedMeal(form({ food_ids: id }))).uncertain, true);
});
test('all enhanced forms wire both confirmed action and progressive fallback', () => {
  const source = ['../features/nutrition/components.tsx', '../features/nutrition/log-food-form.tsx', '../features/glp1/components.tsx'].map(p => readFileSync(new URL(p, import.meta.url), 'utf8')).join('\n');
  for (const [, confirm, fallback] of scenarios) {
    assert.ok(source.includes('action={' + confirm + '} fallbackAction={' + fallback + '}'), confirm);
  }
});
