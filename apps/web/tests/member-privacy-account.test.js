const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const ts=require('typescript');
function load(path,extra={}) {
  const context={exports:{},Date,Intl,TextEncoder,Response,...extra};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,context);
  return context.exports;
}
const account=load('features/safety/member-account.ts');
const boundary=load('features/safety/release-boundary.ts');
const stamp='2027-01-01T16:00:00+00:00';
const owner='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const exportData={schemaVersion:1,scope:'tracking_foundation_only',generatedAt:stamp,memberId:owner,eligibilityAndConsent:null,trackingReceipts:[],checkIns:[{date:'2027-01-01',recordedAt:stamp}],optionalChoices:[],optionalReceipts:[],reviewRequests:[]};
test('new account pages and exact POST export route allowed, legacy lockdown preserved',()=>{
  for(const route of ['/member','/settings/privacy','/settings/billing']) assert.equal(boundary.releaseRouteDecision(route,'GET',true),'allow');
  assert.equal(boundary.releaseRouteDecision('/api/member/tracking-export','POST',true),'allow');
  for(const method of ['GET','HEAD','DELETE']) assert.equal(boundary.releaseRouteDecision('/api/member/tracking-export',method,true),'deny');
  assert.equal(boundary.releaseRouteDecision('/api/member/tracking-export/extra','POST',true),'deny');
  assert.equal(boundary.releaseRouteDecision('/settings/goals','GET',true),'setup');
  assert.equal(boundary.releaseRouteDecision('/dashboard','GET',true),'member');
  assert.equal(boundary.releaseRouteDecision('/','GET',true),'member');
  assert.equal(boundary.legacyFeatureAvailable(),false);
});
test('review types and revision are bounded, no unchecked or arbitrary type',()=>{
  assert.equal(account.validReviewKind('full_data_access'),true);
  for(const bad of ['constructor','__proto__','health_notes','',null]) assert.equal(account.validReviewKind(bad),false);
  assert.equal(account.parseExpectedRevision(''),null);
  assert.equal(account.parseExpectedRevision('2'),2);
  for(const bad of ['0','-1','1.5','9007199254740992',{},'2e0']) assert.equal(account.parseExpectedRevision(bad),undefined);
});
test('review rows must be unique and well formed, extra fields not forwarded',()=>{
  const item={kind:'privacy_support',state:'queued_local',revision:1,requestedAt:stamp,updatedAt:stamp,private:'ignore'};
  assert.equal(account.parseReviewStatus([item])[0].private,undefined);
  for(const bad of [[item,item],[{...item,state:'complete'}],[{...item,revision:0}],[{...item,requestedAt:'invalid'}],[{...item,kind:'unknown'}]]) assert.equal(account.parseReviewStatus(bad),null);
});
test('billing parser returns only explicit projection and rejects inconsistent states',()=>{
  const b={kind:'current',plan:'Premium',status:'active',periodEnd:stamp,cancelAtPeriodEnd:false,recordUpdatedAt:stamp,provider_customer_id:'secret'};
  assert.equal(account.parseBillingSummary(b).provider_customer_id,undefined);
  assert.equal(account.parseBillingSummary({kind:'none',secret:'x'}).secret,undefined);
  for(const bad of [{...b,status:'expired'},{...b,periodEnd:'invalid'},{...b,cancelAtPeriodEnd:'false'},{}]) assert.equal(account.parseBillingSummary(bad),null);
});
test('export bounds and same-member scope fail closed, no stray data',()=>{
  assert.equal(account.scopedExport({...exportData,legacy:'ignore'},owner).legacy,undefined);
  assert.equal(account.scopedExport(exportData,'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'),null);
  for(const bad of [{...exportData,scope:'all'},{...exportData,checkIns:[{...exportData.checkIns[0],weight:90}]},{...exportData,checkIns:Array(5001).fill(exportData.checkIns[0])},{...exportData,eligibilityAndConsent:{birth:'1990-01-01'}}]) assert.equal(account.scopedExport(bad,owner),null);
});
function fixture({local=true,user=owner,authError=null,data=exportData,error=null}={}) {
  const calls=[];
  const route=load('app/api/member/tracking-export/route.ts',{process:{env:{}},require(name) {
    if(name.endsWith('/lib/supabase/server'))return {createClient:async()=>{calls.push('client');return {auth:{getUser:async()=>({data:{user:user?{id:user}:null},error:authError})},rpc:async(name)=>{calls.push(name);return {data,error}}}}};
    if(name.endsWith('/features/safety/foundation'))return {localSafetyFoundationEnabled:()=>local};
    if(name.endsWith('/features/safety/member-account'))return account;
    throw Error(name);
  }});
  const post=(origin='http://127.0.0.1:3000')=>route.POST({nextUrl:{origin:'http://127.0.0.1:3000'},headers:new Headers({origin})});
  return {post,calls,route};
}
test('POST export is private no-store attachment and only calls scoped RPC',async()=>{
  const f=fixture(); const res=await f.post();
  assert.equal(res.status,200);
  assert.match(res.headers.get('cache-control'),/no-store/);
  assert.equal(res.headers.get('content-disposition'),'attachment; filename="tfk-tracking-data.json"');
  assert.equal(res.headers.get('cross-origin-resource-policy'),'same-origin');
  assert.equal((await res.json()).memberId,owner);
  assert.deepEqual(f.calls,['client','tfk_member_tracking_export']);
  assert.equal(f.route.GET,undefined);
});
test('hosted and cross-origin requests deny before client creation',async()=>{
  const hosted=fixture({local:false});assert.equal((await hosted.post()).status,404);assert.deepEqual(hosted.calls,[]);
  const cross=fixture();assert.equal((await cross.post('https://different.example')).status,403);assert.deepEqual(cross.calls,[]);
});
test('missing session, mismatched export owner and over-cap responses deny',async()=>{
  const missing=fixture({user:null});assert.equal((await missing.post()).status,401);assert.deepEqual(missing.calls,['client']);
  assert.equal((await fixture({data:{...exportData,memberId:'other'}}).post()).status,503);
  assert.equal((await fixture({error:{code:'54000'}}).post()).status,413);
  assert.equal((await fixture({error:{code:'42501'}}).post()).status,403);
});
test('member page requires current tracking state and review request UI never claims cancellation',()=>{
  const read=p=>fs.readFileSync(p,'utf8');
  const member=read('app/member/page.tsx');
  assert.match(member,/status\?\.stage!=='tracking_ready'/);
  assert.match(member,/tfk_tracking_status/);
  assert.match(member,/recordMemberCheckIn/);
  assert.match(read('server/actions/member-account.ts'),/tfk_tracking_record_check_in/);
  assert.match(read('components/safety/member-review-form.tsx'),/does not cancel a subscription or stop charges/);
  assert.match(read('app/settings/privacy/page.tsx'),/not a full account export/);
  assert.match(read('app/settings/billing/page.tsx'),/not a live payment-provider check/);
  assert.match(read('lib/data/member-account.ts'),/localSafetyFoundationEnabled\(process.env\)/);
});
