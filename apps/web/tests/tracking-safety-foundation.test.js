const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const context = {exports: {}, URL};
vm.runInNewContext(ts.transpileModule(fs.readFileSync('features/safety/foundation.ts', 'utf8'), {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText, context);
const {localSafetyFoundationEnabled: enabled, parseTrackingStatus: parse} = context.exports;
const env = {TFK_LOCAL_SAFETY_FOUNDATION:'true',NEXT_PUBLIC_SUPABASE_URL:'http://127.0.0.1:54321'};
test('explicit local opt-in and loopback required',()=> {
  assert.equal(enabled(env),true);
  assert.equal(enabled({...env,NEXT_PUBLIC_SUPABASE_URL:'http://localhost:54321'}),true);
  for (const e of [{}, {...env,TFK_LOCAL_SAFETY_FOUNDATION:'false'}, {...env,VERCEL:'1'}, {...env,VERCEL_ENV:'preview'}]) assert.equal(enabled(e),false);
});
test('nonlocal, credentialed and ambiguous URLs denied',()=> {
  for (const url of ['https://127.0.0.1:54321','https://example.supabase.co','http://localhost.evil:54321','http://localhost:54321/path','http://localhost:54321/?x=1','http://user@localhost:54321','http://localhost:54321/#x','http://localhost']) assert.equal(enabled({...env,NEXT_PUBLIC_SUPABASE_URL:url}),false,url);
});
const doc = {version:'test-1',text:'Synthetic notice',digest:'a'.repeat(64)};
const ready = {stage:'tracking_ready',policyId:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',terms:doc,privacy:doc,processing:doc,checkedInToday:false};
test('restricted statuses discard all sensitive fields',()=> {
  for (const stage of ['restricted','eligibility_required','policy_unavailable']) assert.equal(JSON.stringify(parse({stage,...{terms:doc,checkedInToday:true}})),JSON.stringify({stage}));
});
test('only recognized ready and consent statuses accepted',()=> {
  for (const stage of ['notices_required','processing_required','setup_required','tracking_ready']) assert.equal(parse({...ready,stage}).stage,stage);
  for (const v of [null,{}, {...ready,stage:'premium'}, {...ready,policyId:'invalid'}, {...ready,privacy:{...doc,digest:'x'}}, {...ready,processing:{...doc,text:''}}, {...ready,checkedInToday:'false'}, {...ready,stage:'setup_required',checkedInToday:true}]) assert.equal(parse(v),null);
});
test('no default checked choices or automatic tracking writes in UI',()=> {
  const page=fs.readFileSync('app/safety/setup/page.tsx','utf8');
  assert.doesNotMatch(page,/defaultChecked|type="checkbox"[^>]* checked[ =]/);
  assert.match(page,/form action=\{recordTrackingCheckIn\}/);
  assert.match(page,/form action=\{withdrawTrackingProcessing\}/);
  assert.match(page,/localSafetyFoundationEnabled\(process.env\)/);
});
