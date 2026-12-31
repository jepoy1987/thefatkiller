const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const load = p => readFileSync(join(__dirname,'..',p),'utf8');

test('implemented optional tools are described without promising access or availability', () => {
  for (const path of ['app/page.tsx','app/features/page.tsx','app/about/page.tsx','app/pricing/page.tsx','components/pricing-table.tsx','components/help-center.tsx']) {
    const s=load(path);
    assert.doesNotMatch(s, /coaching.{0,150}(?:are planned future expansions|are planned separately|are part of the future wellness experience)|GLP-1 journaling.{0,150}are planned concepts/i);
    assert.match(s,/account access|account-dependent|ACCOUNT-DEPENDENT|membership/i);
  }
});
test('pricing stays informational and public offers unapproved', () => {
  const s=load('app/pricing/page.tsx')+load('components/pricing-table.tsx');
  assert.match(s,/Pricing coming soon/i);
  assert.match(s,/public plans, prices, billing terms, and checkout are not finalized or live/i);
  assert.doesNotMatch(s,/\$\d+|checkout\.stripe\.com|Buy now|Subscribe now/i);
});
test('guided content review, care and supplements remain unapproved offerings', () => {
  const s=load('app/page.tsx');
  assert.match(s,/member curriculum is under professional review/);
  assert.match(s,/Planned<\/span><h3>Independent medical care/);
  assert.match(s,/Planned<\/span><h3>Optional supplements/);
});
test('preliminary privacy notice covers optional sensitive inputs and AI processors without claiming verified retention', () => {
  const s=load('app/privacy/page.tsx');
  for(const term of ['progress photos','workout history','coaching notes and messages','medication journal observations','external AI service','deletion-request tool','final notice before commercial launch']) assert.ok(s.includes(term), term);
  assert.match(s,/not the final privacy policy/);
  assert.doesNotMatch(s,/never processed|always deleted|guaranteed deletion/i);
});
test('terms distinguish optional access and retain medical safety and review gates', () => {
  const s=load('app/terms/page.tsx')+load('components/medical-note.tsx');
  assert.match(s,/does not provide medical diagnosis/i);
  assert.match(s,/does not promise specific weight-loss results/i);
  assert.match(s,/may be inaccurate/);
  assert.match(s,/not the final terms of service/);
  assert.match(s,/professional review/);
});
test('illustrative product previews are not testimonials or treatment guidance', () => {
  const s=load('components/product-previews.tsx');
  assert.match(s,/Example coach note/);
  assert.match(s,/Illustrative example/);
  assert.doesNotMatch(s,/hit protein at lunch|Coach Alex/);
});

