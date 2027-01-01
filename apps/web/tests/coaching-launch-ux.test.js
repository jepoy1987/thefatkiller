import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sharingChoices } from '../features/coaching/privacy.ts';
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');

test('absent saved coaching preferences must not imply sharing consent', () => {
  assert.deepEqual(sharingChoices(null), {
    share_progress: false, share_nutrition: false,
    share_accountability: false, share_glp1_summary: false,
  });
});

test('saved choices are preserved without enabling medication detail sharing', () => {
  const saved = { share_progress: true, share_nutrition: false, share_accountability: true, share_glp1_summary: false, share_glp1_details: true };
  assert.deepEqual(sharingChoices(saved), { share_progress: true, share_nutrition: false, share_accountability: true, share_glp1_summary: false });
});

test('privacy form uses saved choices and shows absent preferences warning', () => {
  const ui = read('../features/coaching/components.tsx');
  assert.match(ui, /sharingChoices\(privacy\)/);
  assert.match(ui, /No sharing preferences saved/);
  for (const key of ['share_progress', 'share_nutrition', 'share_accountability', 'share_glp1_summary']) assert.match(ui, new RegExp('choices\\.' + key));
  assert.doesNotMatch(ui, /privacy\?\.share_[a-z0-9_]+\?\?true/);
});

test('failed privacy fetch blocks the form rather than presenting empty choices', () => {
  const data = read('../lib/data/coaching.ts');
  const page = read('../app/coaching/page.tsx');
  assert.match(data, /privacyUnavailable:Boolean\(privacyResult.error\)/);
  assert.match(page, /data.privacyUnavailable \? <Alert variant="error">.* : <PrivacyForm privacy=\{data.privacy\}/);
});

test('existing coach goal edit fields have goal-specific accessible labels and matching bounds', () => {
  const source = read('../features/coaching/components.tsx');
  for (const [field, label] of [['title','Goal'],['description','Description'],['category','Category'],['priority','Priority'],['date','Target date']]) {
    assert.ok(source.includes('id={`edit-${g.id}-' + field + '`} label="' + label + '"'));
    assert.equal(source.split('id={`edit-${g.id}-' + field + '`}').length - 1, 2);
  }
  assert.match(source, /name="title" defaultValue=\{g.title\} required maxLength=\{120\}/);
  assert.match(source, /name="description" defaultValue=\{g.description\?\?''\} maxLength=\{1000\}/);
});

test('billing copy no longer marks existing training and coach features future, but billing remains disconnected', () => {
  const source = read('../app/settings/billing/page.tsx');
  assert.doesNotMatch(source, /futureFeatures|>Future</);
  assert.match(source, /Online billing is not connected yet/);
  assert.match(source, /Coaching requires the appropriate role or an active assigned relationship/);
  assert.match(source, /entitlements.features.map/);
  assert.match(source, /matrix.filter/);
});

test('sharing confirms the relationship-bound authenticated write before navigating and preserves the fallback', () => {
  const action = read('../server/actions/coaching.ts');
  const body = action.split('export async function confirmCoachingPrivacy')[1].split('export async function updateCoachingPrivacy')[0];
  assert.match(body, /coachingPrivacySchema\.safeParse/);
  assert.match(body, /share_glp1_details:false/);
  assert.match(body, /await requireUser\(supabase\)/);
  assert.match(body, /rpc\('save_coaching_privacy',\{p_relationship_id:relationshipId/);
  assert.doesNotMatch(body, /\.upsert\(/);
  assert.match(body, /formValue\(data,'relationship_id'\)/);
  assert.match(body, /if\(error\) return mutationWriteFailure/);
  assert.match(body, /return confirmedMutation\('\/coaching\?message='/);
  assert.doesNotMatch(body, /redirect\(/);
  assert.match(action, /const result=await confirmCoachingPrivacy\(data\);\s*if\(!result\.ok\) redirectWithError/);
  const ui = read('../features/coaching/components.tsx');
  assert.match(ui, /<ConfirmedMutationForm action=\{confirmCoachingPrivacy\} fallbackAction=\{updateCoachingPrivacy\} recoveryHref="\/coaching"/);
  const form = read('../components/forms/confirmed-mutation-form.tsx');
  assert.match(form, /if \(locked\.current\) return/);
  assert.match(form, /Confirmation is taking longer than expected. Do not submit again/);
  assert.match(form, /window\.location\.replace\(result\.href\)/);
});

test('known plan descriptions do not repeat stale future promises from the database', () => {
  const page = read('../app/settings/billing/page.tsx');
  assert.match(page, /description=\{planDescription\(plan.code\)\}/);
  assert.doesNotMatch(page, /description=\{plan.description/);
  assert.match(page, /Some tools require configured services/);
  assert.match(page, /for eligible roles and assigned relationships/);
  assert.match(page, /Online billing is not connected yet/);
});
