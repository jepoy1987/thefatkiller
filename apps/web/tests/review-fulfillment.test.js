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
test('exact local review and POST download paths, never legacy admin routes',()=>{
 assert.equal(boundary.releaseRouteDecision('/admin/privacy-review','GET',true),'allow');
 assert.equal(boundary.releaseRouteDecision('/admin/support','GET',true),'setup');
 assert.equal(boundary.releaseRouteDecision('/api/member/reviewed-export','POST',true),'allow');
 for(const method of ['GET','HEAD','PUT'])assert.equal(boundary.releaseRouteDecision('/api/member/reviewed-export',method,true),'deny');
 assert.equal(boundary.releaseRouteDecision('/api/member/reviewed-export/extra','POST',true),'deny');
});
test('case metadata validates exact identity, revision and outcome',()=>{
 assert.equal(review.parseCase({...c,notes:'private'},owner,false).notes,undefined);
 for(const bad of [{...c,caseId:target},{...c,revision:0},{...c,outcome:'export_ready'},{...c,kind:'constructor'}])assert.equal(review.parseCase(bad,owner,false),null);
 assert.equal(review.parseCase({...c,outcome:'export_ready'},owner,true).outcome,'export_ready');
 assert.equal(review.parseCase({...c,outcome:'billing_review_recorded'},owner,true),null);
});
test('member fulfillment cannot yield downloads for unrelated outcomes',()=>{
 const r={kind:'full_data_access',revision:1,outcome:'export_ready',recordedAt:stamp,downloadAvailable:true,downloadExpiresAt:stamp};
 assert.equal(review.parseFulfillments([r])[0].downloadAvailable,true);
 assert.equal(review.parseFulfillments([r,r]),null);
 assert.equal(review.parseFulfillments([{...r,kind:'billing_support',outcome:'billing_review_recorded'}]),null);
 assert.equal(review.parseFulfillments([{...r,downloadExpiresAt:null}]),null);
});
test('reviewed subset validates identity, nested scope and row bounds',()=>{
 assert.equal(review.parseReviewedExport({...reviewed,secret:'ignore'},owner).secret,undefined);
 assert.equal(review.parseReviewedExport(reviewed,target),null);
 const weight={id:target,weightKg:75,recordedAt:stamp};
 assert.ok(review.parseReviewedExport({...reviewed,weightEntries:[weight]},owner));
 for(const bad of [{...reviewed,weightEntries:[{...weight,notes:'private'}]},{...reviewed,weightEntries:Array(5001).fill(weight)},{...reviewed,trackingFoundation:{...exportData,memberId:target}},{...reviewed,profile:{firstName:'a',lastName:'b',displayName:'c',timezone:'UTC',birth:'private'}},{...reviewed,excludedCategories:[]}])assert.equal(review.parseReviewedExport(bad,owner),null);
});
function fixture({local=true,user=owner,authError=null,data=reviewed,error=null}={}) {
  const calls=[];
  const route=load('app/api/member/reviewed-export/route.ts',{process:{env:{}},require(name) {
    if(name.endsWith('/lib/supabase/server'))return {createClient:async()=>{calls.push('client');return {auth:{getUser:async()=>({data:{user:user?{id:user}:null},error:authError})},rpc:async(name)=>{calls.push(name);return {data,error}}}}};
    if(name.endsWith('/features/safety/foundation'))return {localSafetyFoundationEnabled:()=>local};
    if(name.endsWith('/features/safety/review-fulfillment'))return review;
    throw Error(name);
  }});
  const post=(origin='http://127.0.0.1:3000')=>route.POST({nextUrl:{origin:'http://127.0.0.1:3000'},headers:new Headers({origin})});
  return {post,calls,route};
}
test('POST export is private no-store attachment and only calls scoped RPC',async()=>{
  const f=fixture(); const res=await f.post();
  assert.equal(res.status,200);
  assert.match(res.headers.get('cache-control'),/no-store/);
  assert.equal(res.headers.get('content-disposition'),'attachment; filename="tfk-reviewed-account-subset.json"');
  assert.equal(res.headers.get('cross-origin-resource-policy'),'same-origin');
  assert.equal((await res.json()).memberId,owner);
  assert.deepEqual(f.calls,['client','tfk_member_reviewed_export']);
  assert.equal(f.route.GET,undefined);
});
test('hosted and cross-origin requests deny before client creation',async()=>{
  const hosted=fixture({local:false});assert.equal((await hosted.post()).status,404);assert.deepEqual(hosted.calls,[]);
  const cross=fixture();assert.equal((await cross.post('https://different.example')).status,403);assert.deepEqual(cross.calls,[]);
});
test('missing session, mismatched export owner and over-cap responses deny',async()=>{
  const missing=fixture({user:null});assert.equal((await missing.post()).status,401);assert.deepEqual(missing.calls,['client']);
  assert.equal((await fixture({data:{...reviewed,memberId:'other'}}).post()).status,503);
  assert.equal((await fixture({error:{code:'54000'}}).post()).status,413);
  assert.equal((await fixture({error:{code:'42501'}}).post()).status,403);
});
