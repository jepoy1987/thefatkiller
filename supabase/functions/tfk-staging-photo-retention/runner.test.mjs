import test from 'node:test';
import assert from 'node:assert/strict';
import { stagingPhotoRetention } from './runner.ts';

const origin = 'https://nxppfepdgvevlmthzacc.supabase.co';
const endpoint = origin + '/functions/v1/tfk-staging-photo-retention';
const user = '11111111-1111-4111-8111-111111111111';
const id = '22222222-2222-4222-8222-222222222222';
const claim = '33333333-3333-4333-8333-333333333333';
const env = { SUPABASE_URL: origin, SUPABASE_SERVICE_ROLE_KEY: 'mock-service-key',
  DENO_DEPLOYMENT_ID: 'nxppfepdgvevlmthzacc_synthetic_1', TFK_STAGING_PHOTO_RUNNER_ENABLED: 'true',
  TFK_STAGING_PHOTO_RUNNER_USER_ID: user, TFK_STAGING_PHOTO_RUNNER_FIXTURE_ID: id, TFK_STAGING_PHOTO_RUNNER_SECRET: 'a'.repeat(64) };
const headers = { authorization: 'Bearer mock.gateway.jwt.value', 'x-tfk-cleanup-secret': env.TFK_STAGING_PHOTO_RUNNER_SECRET };
const req = (patch={}) => new Request(endpoint,{method:'POST',headers,...patch});
const count = n=>new Response(null,{headers:{'Content-Range':'*/'+n}});
const empty = async()=>count(0);

test('wrong project, deployment, disabled flag or bad runtime config never invokes backend',async()=>{
  let calls=0;
  for(const patch of [{SUPABASE_URL:'https://other.supabase.co'},{DENO_DEPLOYMENT_ID:'other_synthetic_1'},
    {TFK_STAGING_PHOTO_RUNNER_ENABLED:'false'},{TFK_STAGING_PHOTO_RUNNER_ENABLED:undefined},
    {TFK_STAGING_PHOTO_RUNNER_USER_ID:'invalid'},{TFK_STAGING_PHOTO_RUNNER_FIXTURE_ID:'invalid'},{TFK_STAGING_PHOTO_RUNNER_SECRET:'short'},
    {SUPABASE_SERVICE_ROLE_KEY:''},{SUPABASE_SERVICE_ROLE_KEY:env.TFK_STAGING_PHOTO_RUNNER_SECRET}]){
    assert.equal((await stagingPhotoRetention(req(),{...env,...patch},async()=>{calls++;return empty();})).status,404);
  }
  assert.equal(calls,0);
});
test('wrong method, wrong route, query and gateway token alone are rejected without backend',async()=>{
  let calls=0;const transport=async()=>{calls++;return empty();};
  for(const [request,status] of [[req({method:'GET'}),405],[new Request(endpoint+'?user=other',{method:'POST',headers}),404],
    [new Request(origin+'/functions/v1/other',{method:'POST',headers}),404],
    [req({headers:{authorization:headers.authorization}}),401],[req({headers:{'x-tfk-cleanup-secret':headers['x-tfk-cleanup-secret']}}),401],
    [req({headers:{...headers,'x-tfk-cleanup-secret':'b'.repeat(64)}}),401]]){
    assert.equal((await stagingPhotoRetention(request,env,transport)).status,status);
  }
  assert.equal(calls,0);
});
test('fixed scope, request body ignored, empty success count only',async()=>{
  const calls=[];
  const result=await stagingPhotoRetention(req({body:JSON.stringify({user:'OTHER',url:'https://other.invalid',limit:1000})}),env,async(input,opts)=>{
    const url=new URL(input);calls.push({origin:url.origin,path:url.pathname,scope:url.searchParams.get('user_id'),method:opts.method,redirect:opts.redirect});
    return count(0);
  });
  assert.equal(result.status,200);assert.deepEqual(await result.json(),{result:'ok',examined:0,cleared:0,failed:0});
  assert.deepEqual(calls,[{origin,path:'/rest/v1/food_photo_analyses',scope:'eq.'+user,method:'HEAD',redirect:'error'}]);
});
test('scoped expired fixture is deleted and acknowledged with exact owner, lease and path',async()=>{
  const path=`${user}/${id}-1.jpg`;let calls=[];
  const result=await stagingPhotoRetention(req(),env,async(input,opts)=>{
    const u=new URL(input);const p=u.pathname;calls.push({p,method:opts.method,body:opts.body?JSON.parse(opts.body):null,id:u.searchParams.get('id')});
    if(calls.length<=2)return count(1);
    if(calls.length===3)return Response.json([{id,user_id:user,attempts:1,storage_path:path,cleanup_claim:claim,expires_at:'2000-01-01T00:00:00Z'}]);
    if(calls.length===4)return Response.json([]);return Response.json(true);
  });
  assert.equal(result.status,200);assert.deepEqual(await result.json(),{result:'ok',examined:1,cleared:1,failed:0});
  assert.equal(calls[1].id,'eq.'+id);
  assert.deepEqual(calls[2].body,{p_limit:1,p_user_id:user});
  assert.deepEqual(calls.slice(3),[{p:'/storage/v1/object/food-analysis',method:'DELETE',body:{prefixes:[path]},id:null},
    {p:'/rest/v1/rpc/complete_staging_food_photo_cleanup',method:'POST',body:{p_id:id,p_user_id:user,p_claim:claim,p_path:path},id:null}]);
});
test('unexpected eligible count or wrong fixture ID fails before claiming',async()=>{
  for(const counts of [[2],[1,0]]){
    let calls=0;const res=await stagingPhotoRetention(req(),env,async()=>count(counts[calls++]));
    assert.equal(res.status,409);assert.equal(calls,counts.length);
  }
});
test('foreign owner, wrong fixture and backend failures never expose rows or exception content',async()=>{
  for(const wrong of [{user_id:'99999999-9999-4999-8999-999999999999'},{id:'99999999-9999-4999-8999-999999999999'}]){
    let calls=0;const events=[];
    const foreign=await stagingPhotoRetention(req(),env,async()=>{calls++;if(calls<=2)return count(1);return Response.json([{id,user_id:user,attempts:1,storage_path:'PRIVATE',cleanup_claim:claim,expires_at:'2000-01-01T00:00:00Z',...wrong}]);},e=>events.push(e));
    assert.equal(calls,3);assert.equal(foreign.status,503);assert.deepEqual(await foreign.json(),{result:'failed',examined:1,cleared:0,failed:1});
    assert.doesNotMatch(JSON.stringify(events),/PRIVATE|99999999/);
  }
  const failed=await stagingPhotoRetention(req(),env,async()=>{throw new Error('RAW SECRET PATH');});
  assert.equal(failed.status,503);assert.deepEqual(await failed.json(),{result:'failed'});
});
