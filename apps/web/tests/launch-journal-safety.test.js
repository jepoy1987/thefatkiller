import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');

test('initial medication choice is blank, required, and editing preserves a recorded choice', async () => {
  const s = await read('../features/glp1/components.tsx');
  assert.match(s, /useState<GLP1MedicationProfile\['medication_name'\] \| ''>\(profile\?\.medication_name \?\? ''\)/);
  assert.match(s, /name="medication_name"[^\n]+?required><option value="" disabled>Select your medication<\/option>/);
  assert.doesNotMatch(s, /profile\?\.medication_name \?\? 'semaglutide'/);
});

test('new medication events require an explicit status and symptoms do not preselect a related dose', async () => {
  const s = await read('../features/glp1/components.tsx');
  assert.match(s, /useState<GLP1DoseLog\['event_type'\] \| ''>\(log\?\.event_type\?\?''\)/);
  assert.match(s, /required><option value="" disabled>Select recorded status<\/option>/);
  assert.match(s, /name="dose_log_id" defaultValue=""><option value="">No linked dose<\/option>/);
  assert.doesNotMatch(s, /defaultValue=\{doses\[0\]/);
  assert.match(s, /Dose is never prefilled/);
});

test('onboarding does not suggest numeric targets or a preselected weight-loss or activity goal', async () => {
  const s = await read('../features/onboarding/onboarding-form.tsx');
  assert.match(s, /name="goal_type" defaultValue="" required><option value="" disabled>/);
  assert.match(s, /name="activity_level" defaultValue="" required><option value="" disabled>/);
  assert.doesNotMatch(s, /placeholder: '\d+/);
  assert.doesNotMatch(s, /placeholder=\{target\.placeholder\}/);
  assert.match(s, /TFK does not calculate or recommend intake, weight or activity targets/);
});

test('dashboard and nutrition compare saved values without intake-limit or calorie-progress framing', async () => {
  const [dashboard, cards, nutrition, page] = await Promise.all([
    read('../app/dashboard/page.tsx'), read('../features/dashboard/components.tsx'),
    read('../features/nutrition/components.tsx'), read('../app/nutrition/page.tsx'),
  ]);
  assert.match(dashboard, /not recommended intake limits/);
  assert.match(cards, /helper=\{nutrition \? 'Logged \/ saved target' : helper\}/);
  assert.match(cards, /progress=\{!nutrition && target\.target > 0/);
  assert.match(nutrition, /const hydration=name==='Water'/);
  assert.match(nutrition, /hydration\?<><div[^>]+[\s\S]*?Logged \/ saved target/);
  assert.match(page, /not recommended intake limits/);
});

test('settings describe existing targets as user-saved values rather than recommendations', async () => {
  const s = await read('../features/goals/goal-settings-form.tsx');
  assert.match(s, /not app-generated recommendations or intake limits/);
  assert.match(s, /defaultValue=\{field\.current\}/);
});
