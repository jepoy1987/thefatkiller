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

const review=load('features/safety/review-fulfillment.ts',{require:()=>account});
const target='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const reviewed={schemaVersion:1,scope:'reviewed_account_subset',generatedAt:stamp,memberId:owner,trackingFoundation:exportData,profile:null,weightEntries:[],bodyMeasurements:[],waterLogs:[],dailyCheckIns:[],billingSummary:{kind:'none'},excludedCategories:['unreviewed legacy fields and records','shared or third-party data','free text','media and storage data','provider identifiers','authentication credentials','backup and audit records']};
const c={caseId:owner,targetId:target,kind:'full_data_access',revision:1,expiresAt:stamp,outcome:null};
const expanded=load('features/safety/comprehensive-privacy.ts',{require:()=>review});
const data={schemaVersion:1,scope:'expanded_member_records',memberId:owner,generatedAt:stamp,reviewedFoundation:reviewed,sections:Object.fromEntries(expanded.sectionNames.map(k=>[k,[]])),excludedCategories:['media bytes and storage locations','shared conversations and coaching records','derived AI content and inputs','third-party identities and references','provider identifiers and credentials','notifications and operational audit or backup data','unreviewed fields']};
test('expanded export inventory and scope validated',()=>{
 assert.equal(expanded.sectionNames.length,32);
 assert.ok(expanded.parseComprehensiveExport(data,owner));
 assert.equal(expanded.parseComprehensiveExport(data,target),null);
 assert.equal(expanded.parseComprehensiveExport({...data,sections:{...data.sections,unknown:[]}},owner),null);
 assert.equal(expanded.parseComprehensiveExport({...data,sections:{...data.sections,weight:[{secret:'no'}]}},owner),null);
 assert.equal(expanded.parseComprehensiveExport({...data,reviewedFoundation:{...reviewed,memberId:target}},owner),null);
});
test('sandbox evidence must be exact scoped historical outcome',()=>{
 const e={kind:'cancellation_review',revision:1,status:'canceled',cancelAtPeriodEnd:true,periodEnd:stamp,receiptRecordedAt:stamp,verifiedAt:stamp,scope:'sandbox_only',providerId:'hide'};
 assert.equal(expanded.parseSandboxEvidence([e])[0].providerId,undefined);
 assert.equal(expanded.parseSandboxEvidence([{...e,scope:'live'}]),null);
 assert.equal(expanded.parseSandboxEvidence([e,e]),null);
 assert.equal(expanded.parseSandboxEvidence([{...e,status:'refunded'}]),null);
});
test('new exact routes preserve legacy quarantine',()=>{
 assert.equal(boundary.releaseRouteDecision('/admin/owner-review','GET',true),'allow');
 assert.equal(boundary.releaseRouteDecision('/admin/support','GET',true),'setup');
 assert.equal(boundary.releaseRouteDecision('/api/member/comprehensive-export','POST',true),'allow');
 assert.equal(boundary.releaseRouteDecision('/api/member/comprehensive-export','GET',true),'deny');
 assert.equal(boundary.releaseRouteDecision('/api/member/comprehensive-export/extra','POST',true),'deny');
});
function fixture({local=true,user=owner,payload=data,error=null}={}){
 const calls=[];
 const route=load('app/api/member/comprehensive-export/route.ts',{process:{env:{}},require(name){
  if(name.endsWith('/lib/supabase/server'))return {createClient:async()=>{calls.push('client');return {auth:{getUser:async()=>({data:{user:user?{id:user}:null},error:null})},rpc:async(name)=>{calls.push(name);return {data:payload,error}}}}};
  if(name.endsWith('/features/safety/foundation'))return {localSafetyFoundationEnabled:()=>local};
  if(name.endsWith('/features/safety/comprehensive-privacy'))return expanded;
  throw Error(name);
 }});
 const post=(origin='http://127.0.0.1:3000')=>route.POST({nextUrl:{origin:'http://127.0.0.1:3000'},headers:new Headers({origin})});
 return {post,calls,route};
}
test('expanded local endpoint private attachment and no arbitrary RPC',async()=>{
 const f=fixture(),r=await f.post();assert.equal(r.status,200);
 assert.match(r.headers.get('cache-control'),/no-store/);assert.equal(r.headers.get('content-disposition'),'attachment; filename="tfk-expanded-account-records.json"');
 assert.equal((await r.json()).memberId,owner);assert.deepEqual(f.calls,['client','tfk_member_comprehensive_export']);assert.equal(f.route.GET,undefined);
});
test('hosted, cross-origin, missing session and mismatched export fail closed',async()=>{
 const f=fixture({local:false});assert.equal((await f.post()).status,404);assert.deepEqual(f.calls,[]);
 const x=fixture();assert.equal((await x.post('https://outside.test')).status,403);assert.deepEqual(x.calls,[]);
 assert.equal((await fixture({user:null}).post()).status,401);
 assert.equal((await fixture({payload:{...data,memberId:target}}).post()).status,503);
 assert.equal((await fixture({error:{code:'54000'}}).post()).status,413);
});
test('owner and verified billing use the local server-side boundary',()=>{
 const read=p=>fs.readFileSync(p,'utf8');
 assert.match(read('app/admin/owner-review/page.tsx'),/requireLocalMember/);
 assert.match(read('app/admin/owner-review/page.tsx'),/tfk_owner_review_access/);
 assert.match(read('server/actions/owner-review.ts'),/tfk_owner_issue_review/);
 assert.match(read('server/actions/owner-review.ts'),/tfk_owner_revoke_review/);
 assert.match(read('server/actions/review-fulfillment.ts'),/tfk_admin_resolve_sandbox_billing/);
 assert.match(read('app/settings/billing/page.tsx'),/not live payment or cancellation confirmation/);
});
