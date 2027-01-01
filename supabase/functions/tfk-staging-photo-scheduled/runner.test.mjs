import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { scheduledPhotoRetention } from './runner.ts';
const ref='nxppfepdgvevlmthzacc',base='https://'+ref+'.supabase.co',name='tfk-staging-photo-scheduled';
const actor='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',fixture='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const lease='cccccccc-cccc-4ccc-8ccc-cccccccccccc',secret='ab'.repeat(32),now=Date.parse('2027-01-01T07:00:00Z');
const env={SUPABASE_URL:base,DENO_DEPLOYMENT_ID:ref+'_test',SUPABASE_SERVICE_ROLE_KEY:'mock-service-role-not-a-real-key',
 TFK_STAGING_SCHEDULED_PHOTO_ENABLED:'true',TFK_STAGING_SCHEDULED_PHOTO_USER_ID:actor,
 TFK_STAGING_SCHEDULED_PHOTO_FIXTURE_ID:fixture,TFK_STAGING_SCHEDULED_PHOTO_HMAC_KEY:secret,
 TFK_STAGING_SCHEDULED_PHOTO_UNTIL:'2027-01-04T01:00:00Z'};
const path=actor+'/'+fixture+'-1.jpg';
const row={id:fixture,user_id:actor,attempts:1,storage_path:path,cleanup_claim:lease,
 expires_at:new Date(now-3600000).toISOString(),cleanup_lease_until:new Date(now+300000).toISOString()};
const claimPath='/rest/v1/rpc/claim_scheduled_staging_photo_fixture',deletePath='/storage/v1/object/food-analysis',
 ackPath='/rest/v1/rpc/complete_scheduled_staging_photo_fixture';
function request({stamp=String(now/1000),nonce=randomUUID(),key=secret,headers={},method='POST',query='',url=base,
 body='{"actor":"foreign","fixture":"foreign","path":"foreign","max":999}'}={}){
 const signature=createHmac('sha256',Buffer.from(key,'hex')).update('tfk-storage-retention-v1:'+ref+':'+name+':'+stamp+':'+nonce).digest('hex');
 return new Request(url+'/functions/v1/'+name+query,{method,headers:{Authorization:'Bearer mock-public-anon-jwt-123456',
  'x-tfk-issued-at':stamp,'x-tfk-nonce':nonce,'x-tfk-signature':signature,...headers},
 ...(method==='POST'?{body}:{} )});
}
function mock(replies){
 const calls=[];
 const fetcher=async(url,opts)=>{
   const u=new URL(url);assert.equal(u.origin,base);assert.equal(opts.redirect,'error');assert.equal(opts.cache,'no-store');
   assert.equal(opts.headers.Authorization,'Bearer '+env.SUPABASE_SERVICE_ROLE_KEY);
   calls.push({path:u.pathname,method:opts.method,body:JSON.parse(opts.body)});
   const reply=replies.shift();if(reply instanceof Error)throw reply;
   assert.notEqual(reply,undefined,'Unexpected extra network request');
   return Array.isArray(reply)&&reply[0]==='HTTP_ERROR'?new Response('failure',{status:503}):Response.json(reply);
 };
 return {calls,fetcher};
}
async function run(req=request(),e=env,replies=[],clock=()=>now){
 const {calls,fetcher}=mock([...replies]);const telemetry=[];
 const res=await scheduledPhotoRetention(req,e,fetcher,clock,r=>telemetry.push(r));
 return {status:res.status,body:await res.json(),calls,telemetry};
}
test('disabled, wrong project/deploy, malformed config, deadline and too-long window fail closed',async()=>{
 for(const patch of [
  {TFK_STAGING_SCHEDULED_PHOTO_ENABLED:'false'}, {SUPABASE_URL:'https://other.supabase.co'},
  {DENO_DEPLOYMENT_ID:'other_test'}, {TFK_STAGING_SCHEDULED_PHOTO_HMAC_KEY:'bad'},
  {TFK_STAGING_SCHEDULED_PHOTO_USER_ID:'bad'}, {TFK_STAGING_SCHEDULED_PHOTO_FIXTURE_ID:'bad'},
  {SUPABASE_SERVICE_ROLE_KEY:''}, {TFK_STAGING_SCHEDULED_PHOTO_UNTIL:new Date(now+39000).toISOString()},
  {TFK_STAGING_SCHEDULED_PHOTO_UNTIL:'2027-01-05T01:00:00Z'}]){
   const r=await run(request(),{...env,...patch});assert.equal(r.status,404);assert.equal(r.calls.length,0);
 }
});
test('wrong method and query rejected without network',async()=>{
 for(const [req,status] of [[request({method:'GET'}),405],[request({query:'?fixture=other'}),404]]){
  const r=await run(req);assert.equal(r.status,status);assert.equal(r.calls.length,0);
 }
});
test('valid gateway JWT alone is insufficient',async()=>{
 const r=await run(request({headers:{'x-tfk-signature':''}}));assert.equal(r.status,401);assert.equal(r.calls.length,0);
});
test('forged HMAC, malformed nonce, missing JWT, stale and future permit rejected',async()=>{
 for(const req of [request({key:'cd'.repeat(32)}),request({nonce:'invalid'}),
 request({headers:{Authorization:''}}),request({stamp:String(now/1000-61)}),request({stamp:String(now/1000+6)})]){
  const r=await run(req);assert.equal(r.status,401);assert.equal(r.calls.length,0);
 }
});
test('permit binds headers: tampering with signed nonce fails',async()=>{
 const r=await run(request({headers:{'x-tfk-nonce':randomUUID()}}));
 assert.equal(r.status,401);assert.equal(r.calls.length,0);
});
test('empty authorized fixture returns zero counts; caller-supplied selectors ignored',async()=>{
 const req=request();const r=await run(req,env,[{result:'empty'}]);assert.equal(r.status,200);
 assert.deepEqual(r.body,{result:'ok',examined:0,cleared:0,failed:0});
 assert.deepEqual(r.calls,[{path:claimPath,method:'POST',body:{p_actor:actor,p_fixture:fixture,
  p_nonce:req.headers.get('x-tfk-nonce'),p_issued_at:new Date(now).toISOString()}}]);
});
test('consumed or missing permit / scope conflict blocks with no delete',async()=>{
 const r=await run(request(),env,[{result:'blocked'}]);assert.equal(r.status,409);
 assert.equal(r.calls.length,1);assert.equal(r.body.failed,1);
});
test('exact fixture deletion by Storage API and permit-bound completion',async()=>{
 const req=request();const r=await run(req,env,[{result:'claimed',row},[{name:path}],true]);
 assert.equal(r.status,200);assert.deepEqual(r.body,{result:'ok',examined:1,cleared:1,failed:0});
 assert.deepEqual(r.calls.map(c=>c.path),[claimPath,deletePath,ackPath]);
 assert.deepEqual(r.calls[1],{path:deletePath,method:'DELETE',body:{prefixes:[path]}});
 assert.deepEqual(r.calls[2].body,{p_actor:actor,p_fixture:fixture,p_nonce:req.headers.get('x-tfk-nonce'),p_claim:lease,p_path:path});
});
test('idempotent missing object can still acknowledge exactly one fixture',async()=>{
 const r=await run(request(),env,[{result:'claimed',row},[],true]);assert.equal(r.body.cleared,1);
});
test('malformed, foreign, future, wrong path, expired lease or attempt number do not delete',async()=>{
 for(const patch of [{id:randomUUID()},{user_id:randomUUID()},{storage_path:'foreign.jpg'},
 {storage_path:null},{attempts:2},{cleanup_claim:'bad'},{expires_at:new Date(now+1).toISOString()},
 {cleanup_lease_until:new Date(now-1).toISOString()},{expires_at:'bad'}]){
  const r=await run(request(),env,[{result:'claimed',row:{...row,...patch}}]);assert.equal(r.status,503);
  assert.equal(r.calls.length,1);assert.equal(r.body.cleared,0);
 }
});
test('delete transport failure never acknowledges',async()=>{
 const r=await run(request(),env,[{result:'claimed',row},new Error('private path')]);assert.equal(r.status,503);
 assert.equal(r.calls.length,2);assert.deepEqual(r.body,{result:'failed',examined:1,cleared:0,failed:1});
 assert(!JSON.stringify(r.telemetry).includes(path));
});
test('unexpected Storage response does not acknowledge wider results',async()=>{
 for(const deleted of [[{name:'foreign.jpg'}],[{name:path},{name:'foreign.jpg'}],{}]){
  const r=await run(request(),env,[{result:'claimed',row},deleted]);assert.equal(r.status,503);assert.equal(r.calls.length,2);
 }
});
test('ack rejected or failing transport remains failed; no false success',async()=>{
 for(const ack of [false,new Error('private payload')]){
  const r=await run(request(),env,[{result:'claimed',row},[],ack]);assert.equal(r.status,503);
  assert.equal(r.calls.length,3);assert.equal(r.body.cleared,0);
 }
});
test('deadline checked before each backend call, no Storage delete after expiry',async()=>{
 const until=new Date(now+60000).toISOString();let ticks=0;
 const clock=()=>++ticks<=2?now:now+60000;
 const r=await run(request(),{...env,TFK_STAGING_SCHEDULED_PHOTO_UNTIL:until},[{result:'claimed',row}],clock);
 assert.equal(r.status,503);assert.equal(r.calls.length,1);
});
test('provider / exception content never returned or logged',async()=>{
 const r=await run(request(),env,[new Error('credential:'+secret+' path:'+path)]);
 assert.deepEqual(r.body,{result:'failed',examined:0,cleared:0,failed:1});
 assert(!JSON.stringify(r.telemetry).includes(secret));assert(!JSON.stringify(r.telemetry).includes(path));
});
