const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
function load(path) {
  const context = {exports: {}};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,context);
  return context.exports;
}
const {releaseRouteDecision:decide,legacyFeatureAvailable:legacy}=load('features/safety/release-boundary.ts');
const {validFeature,parseOptionalNotices:parse}=load('features/safety/optional-consent.ts');
test('legacy data paths closed regardless of signed-in status or consent',()=>{
  for(const path of ['/onboarding','/nutrition','/progress','/settings/goals','/glp1','/insights','/coach','/admin/support','/reports','/training','/some-new-route']) {
    assert.equal(decide(path,'GET',true),'setup');assert.equal(decide(path,'GET',false),'login');assert.equal(decide(path,'POST',true),'deny');
  }
  assert.equal(decide('/dashboard','GET',true),'member');
  assert.equal(decide('/dashboard','GET',false),'login');
  assert.equal(decide('/dashboard','POST',true),'deny');
  assert.equal(legacy(),false);
});
test('account lifecycle and tracking setup remain reachable',()=>{
  for(const path of ['/login','/signup','/forgot-password','/reset-password','/auth/callback','/auth/recovery-callback','/auth/invite','/settings/account','/account-deletion-requested','/safety/setup']) assert.equal(decide(path,'GET',true),'allow');
  assert.equal(decide('/settings/account','POST',true),'allow');
});
test('API routes deny by default; only existing cleanup paths pass to their own auth',()=>{
  for(const path of ['/api/progress-photo/abc','/api/unknown','/nutrition/photo/analyze']) for(const method of ['GET','POST']) assert.equal(decide(path,method,true),'deny');
  assert.equal(decide('/api/internal/food-photo-cleanup','POST',false),'allow');
  assert.equal(decide('/api/internal/staging-food-photo-cleanup','POST',false),'allow');
  assert.equal(decide('/api/internal/food-photo-cleanup/extra','POST',true),'deny');
});
test('feature names are strict and reject prototype properties',()=>{
  for(const f of ['weight','targets','scoring','ai_food_photo','ai_weekly_insights','medication_journal','sensitive_coaching_sharing']) assert.equal(validFeature(f),true);
  for(const f of ['__proto__','constructor','premium','',null,{}]) assert.equal(validFeature(f),false);
});
const notice={feature:'weight',documentId:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',generation:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',version:'v1',notice:'Synthetic',digest:'a'.repeat(64),consentCurrent:true,available:false};
test('optional parser fails closed on malformed or activating documents',()=>{
  assert.equal(parse([notice])[0].consentCurrent,true);
  assert.equal(parse([]).length,0);
  for(const x of [null,{},[notice,notice],[{...notice,available:true}],[{...notice,digest:'bad'}],[{...notice,generation:'bad'}],[{...notice,feature:'unused'}]]) assert.equal(parse(x),null);
});
test('server action and provider entrypoints deny before legacy I/O',()=>{
  const read=p=>fs.readFileSync(p,'utf8');
  const client=read('lib/data/client.ts');
  assert.ok(client.indexOf('if (!legacyFeatureAvailable())')<client.indexOf('return createSessionClient()'));
  for(const [path,io] of [['app/nutrition/photo/analyze/route.ts','const client='],['server/actions/insights.ts','const supabase='],['app/api/progress-photo/[id]/route.ts','const supabase =']]) {
    const src=read(path);const guard=src.indexOf('if (!legacyFeatureAvailable())')!==-1?src.indexOf('if (!legacyFeatureAvailable())'):src.indexOf('if(!legacyFeatureAvailable())');
    assert.ok(guard>=0 && guard<src.indexOf(io),path);
  }
});
test('explicit optional choice and withdrawal do not enable feature',()=>{
  const actions=fs.readFileSync('server/actions/optional-consent.ts','utf8');
  assert.match(actions,/form.get\('agree'\) !== 'yes'/);
  assert.match(actions,/p_grant: grant/);
  assert.match(actions,/localSafetyFoundationEnabled\(process.env\)/);
  const page=fs.readFileSync('app/safety/setup/page.tsx','utf8');
  assert.doesNotMatch(page,/defaultChecked/);
  assert.match(page,/These features remain unavailable/);
  assert.match(page,/form action=\{withdrawOptionalConsent\}/);
});
