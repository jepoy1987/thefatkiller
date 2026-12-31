import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { journeys, mealJournalIdeas, starterWorkouts, getJourney, getStarterWorkout, resolveStarterExercises } from '../features/journeys/catalog.ts';
import { curriculumPreviewEnabled } from '../features/journeys/preview.ts';

const stage = 'https://nxppfepdgvevlmthzacc.supabase.co';

test('review content cannot activate outside a preview connected to exact staging', () => {
  assert.equal(curriculumPreviewEnabled({ VERCEL_ENV: 'preview', NEXT_PUBLIC_SUPABASE_URL: stage }), true);
  for (const env of [
    {}, { VERCEL_ENV: 'production', NEXT_PUBLIC_SUPABASE_URL: stage },
    { VERCEL_ENV: 'preview', NEXT_PUBLIC_SUPABASE_URL: 'https://other.supabase.co' },
    { VERCEL_ENV: 'preview', NEXT_PUBLIC_SUPABASE_URL: stage + '.example.com' },
    { NEXT_PUBLIC_SUPABASE_URL: stage },
  ]) assert.equal(curriculumPreviewEnabled(env), false);
});

test('each phase has four distinct steps and links to existing authenticated tools', () => {
  assert.deepEqual(journeys.map(phase => phase.id), ['lose', 'transition', 'thrive']);
  const targets = new Set(['/nutrition#manual-food-logging', '/nutrition', '/training', '/check-ins', '/progress', '/reports']);
  for (const phase of journeys) {
    assert.equal(phase.steps.length, 4);
    assert.equal(new Set(phase.steps.map(step => step.category)).size, 4);
    for (const step of phase.steps) assert.ok(targets.has(step.href));
    assert.equal(getJourney(phase.id), phase);
  }
  assert.equal(getJourney('../../coach'), undefined);
  assert.equal(mealJournalIdeas.length, 4);
});

test('starter layouts provide only curated names, not targets or unsafe dynamic content', () => {
  assert.equal(starterWorkouts.length, 4);
  for (const workout of starterWorkouts) {
    assert.equal(getStarterWorkout(workout.id), workout);
    assert.equal(workout.exercises.length, 2);
    assert.deepEqual(Object.keys(workout).sort(), ['description', 'exercises', 'id', 'name']);
  }
  assert.equal(getStarterWorkout('arbitrary-user-id'), undefined);
});

test('preset resolution matches unique active shared exercises only', () => {
  const preset = starterWorkouts[0];
  const a = { id: 'a', name: 'Walking', owner_user_id: null, is_active: true };
  const b = { id: 'b', name: 'Mobility flow', owner_user_id: null, is_active: true };
  assert.deepEqual(resolveStarterExercises(preset, [b, a, {...a, id: 'private', owner_user_id: 'any-user'}]), [a, b]);
  assert.equal(resolveStarterExercises(preset, [a]), null);
  assert.equal(resolveStarterExercises(preset, [a, {...b, is_active: false}]), null);
  assert.equal(resolveStarterExercises(preset, [a, {...a, id: 'duplicate'}, b]), null);
  assert.equal(resolveStarterExercises(preset, [a, {...b, owner_user_id: 'any-user'}]), null);
});

test('route entrypoints enforce server-side staging and entitlement checks', () => {
  const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
  const gate = read('../features/journeys/access.ts');
  assert.match(gate, /import 'server-only'/);
  assert.match(gate, /curriculumPreviewEnabled\(process.env\).*notFound/);
  assert.match(gate, /await requireUser/);
  assert.match(gate, /hasFeature\(entitlements, 'workouts'\)/);
  for (const page of ['../app/journeys/page.tsx', '../app/journeys/[phase]/page.tsx']) {
    const source = read(page);
    assert.match(source, /await requireCurriculumAccess/);
    assert.match(source, /!allowed \? <CurriculumUnavailable/);
  }
  const newWorkout = read('../app/training/workouts/new/page.tsx');
  assert.match(newWorkout, /if \(!access.allowed\) redirect/);
  assert.match(newWorkout, /if \(starterId && !preset\) notFound/);
  assert.match(newWorkout, /is\('owner_user_id', null\)/);
});
