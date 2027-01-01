// Local-only signed webhook to durable retry worker integration. Injected mock
// Stripe GETs and fixed service-role SQL RPCs; NO network or scheduled worker.
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { sandboxWebhookHttp } from '../../apps/web/server/billing/sandbox-http.ts';
import { createSandboxRepository } from '../../apps/web/server/billing/sandbox-repository.ts';
import { runSandboxRecoveryOnce, readSandboxRecoveryHealth } from '../../apps/web/server/billing/sandbox-recovery.ts';
import { STRIPE_SANDBOX_API_VERSION } from '../../apps/web/server/billing/stripe-sandbox.ts';

const port=Number(process.env.PGPORT);
assert.ok(process.env.TFK_DISPOSABLE_LOCAL==='1' && process.env.PGHOST==='127.0.0.1' &&
  process.env.PGDATABASE==='postgres' && Number.isInteger(port) && port>1024 && port<65536);
globalThis.fetch=async()=>{throw Error('Unexpected network call');};
const sql = statement => {
  const r=spawnSync('psql',['-X','-qAt','-h','127.0.0.1','-p',String(port),'-U','postgres','-d','postgres','-v','ON_ERROR_STOP=1'],
    {input:statement,encoding:'utf8',timeout:15000});
  if(r.status!==0) throw Error('Local SQL failed');
  return r.stdout.trim().split('\n').at(-1);
};
const literal=v=>v===null?'null':typeof v==='boolean'?(v?'true':'false'):typeof v==='number'&&Number.isSafeInteger(v)?String(v):
  typeof v==='string'?"'"+v.replaceAll("'","''")+"'":(()=>{throw Error('Invalid RPC argument');})();
const names=new Set(['tfk_sandbox_claim_checkout','tfk_sandbox_attach_customer','tfk_sandbox_attach_session',
  'tfk_sandbox_record_checkout','tfk_sandbox_claim_event','tfk_sandbox_record_subscription',
  'tfk_sandbox_claim_due_event','tfk_sandbox_fail_event','tfk_sandbox_recovery_health']);
let rpcCalls=0, fetchCalls=0;
const rpc=async(name,args)=>{
  assert.ok(names.has(name));
  for(const k of Object.keys(args)) assert.match(k,/^p_[a-z_]+$/);
  rpcCalls++;
  return JSON.parse(sql('begin; set local role service_role; select to_jsonb(public.'+name+'('+
    Object.entries(args).map(([k,v])=>k+'=>'+literal(v)).join(',')+')); commit;'));
};
const repository=createSandboxRepository(rpc);
const host='thefatkiller-web-git-owner-phase3-stripe-sandbox-projects-tam.vercel.app';
// The adapter requires these exact inert strings to enter sandbox mode.
// The injected fetcher and SQL adapter never send a network request.
const env={VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'owner/phase3-stripe-sandbox',
  VERCEL_BRANCH_URL:host,TFK_STRIPE_SANDBOX_ORIGIN:'https://'+host,
  NEXT_PUBLIC_SUPABASE_URL:'https://nxppfepdgvevlmthzacc.supabase.co',
  TFK_STRIPE_SANDBOX_ENABLED:'true',TFK_STRIPE_SANDBOX_DB_ENABLED:'true',
  TFK_STRIPE_SANDBOX_SECRET_KEY:'sk_test_MOCKNOTAREALKEY12345',
  TFK_STRIPE_SANDBOX_WEBHOOK_SECRET:'whsec_MOCKNOTAREALSECRET12345',
  TFK_STRIPE_SANDBOX_PREMIUM_PRICE_ID:'price_mock',TFK_STRIPE_SANDBOX_PORTAL_CONFIGURATION_ID:'bpc_mock',
  TFK_STRIPE_SANDBOX_DB_SERVICE_KEY:'MOCKNOTAREALDBSERVICECREDENTIAL12345'};
assert.equal(sql('select count(*) from auth.users'),'0');
assert.equal(sql('select count(*) from tfk_stripe_sandbox.event_identities'),'0');
const user=randomUUID(),opaque=randomUUID().replaceAll('-','');
const customer='cus_'+opaque, session='cs_test_'+opaque, sub='sub_'+opaque;
const now=()=>Math.floor(Date.now()/1000);
let canonicalStatus='active', unavailable=false, checkout, subscription;
const deps={getVerifiedUserId:async()=>{throw Error('Webhook cannot use browser session');},
  getRepository:()=>repository,
  fetcher:async(target,opts)=>{
    const u=new URL(target);
    assert.equal(u.origin,'https://api.stripe.com');
    assert.equal(opts.method,'GET');
    fetchCalls++;
    if(unavailable)return new Response('synthetic failure',{status:503});
    if(u.pathname==='/v1/checkout/sessions/'+session)return Response.json(checkout);
    assert.equal(u.pathname,'/v1/subscriptions/'+sub);
    return Response.json({...subscription,status:canonicalStatus});
  }};
const event=(id,created=now()-10,status='active')=>({object:'event',id,livemode:false,
  api_version:STRIPE_SANDBOX_API_VERSION,created,type:'customer.subscription.updated',
  data:{object:{object:'subscription',id:sub,customer,livemode:false,status}}});
const send=async(e,status,expected,invalid=false)=>{
  const bytes=Buffer.from(JSON.stringify(e)), t=now();
  const sig='t='+t+',v1='+createHmac('sha256',env.TFK_STRIPE_SANDBOX_WEBHOOK_SECRET).update(t+'.').update(bytes).digest('hex');
  const result=await sandboxWebhookHttp(new Request(env.TFK_STRIPE_SANDBOX_ORIGIN+'/api/billing/sandbox/webhook',
    {method:'POST',headers:{'content-type':'application/json','stripe-signature':invalid?'invalid':sig},body:bytes}),env,deps);
  assert.equal(result.status,status);assert.deepEqual(await result.json(),{state:expected});
};
const counts=()=>sql("select (select count(*) from tfk_stripe_sandbox.event_identities)||':'||(select count(*) from tfk_stripe_sandbox.event_receipts)");
const snap=()=>sql("select coalesce(subscription_status,'none') from tfk_stripe_sandbox.bindings");
try {
  sql("insert into auth.users(id,aud,role,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data) values ("+
    literal(user)+",'authenticated','authenticated',"+literal(user+'@signed.example.test')+",now(),'{}','{}');"+
    "update public.profiles set onboarding_completed=true where id="+literal(user)+";"+
    "insert into tfk_stripe_sandbox.allowed_users(user_id,enabled,expires_at) values("+literal(user)+",true,now()+interval '1 hour');");
  const initial=await repository.claimForVerifiedSyntheticUser(user);
  assert.equal(initial.state,'claimed');
  assert.equal(await repository.attachCustomer(initial,customer),true);
  assert.equal(await repository.attachSession(initial,session),true);
  assert.equal(await repository.recordCanonicalState(initial,{sessionId:session,status:'open',expiresAt:new Date(Date.now()+600000).toISOString(),subscriptionId:null}),true);
  const metadata={tfk_sandbox_binding:initial.bindingId,tfk_sandbox_reservation:initial.reservationId};
  checkout={object:'checkout.session',livemode:false,id:session,mode:'subscription',customer,client_reference_id:initial.bindingId,
    metadata,expires_at:now()+600,status:'complete',subscription:sub};
  subscription={object:'subscription',livemode:false,id:sub,customer,metadata,current_period_start:now()-300,current_period_end:now()+86400,
    cancel_at_period_end:false,cancel_at:null,trial_end:null,pause_collection:null,
    items:{data:[{price:{id:'price_mock',livemode:false,type:'recurring'},quantity:1}],has_more:false}};
  const subscriptionChecksum=()=>sql("select md5(coalesce(string_agg(to_jsonb(s)::text,',' order by s.id),'')) from public.user_subscriptions s");
  const membershipBefore=subscriptionChecksum();
  const e=event('evt_'+opaque);
  const tick=()=>runSandboxRecoveryOnce(env,rpc,deps.fetcher);
  const signal=()=>readSandboxRecoveryHealth(env,rpc);
  const job=id=>JSON.parse(sql("select to_jsonb(j) from tfk_stripe_sandbox.recovery_jobs j where event_id="+literal(id)));
  const advance=id=>sql("update tfk_stripe_sandbox.recovery_jobs set next_attempt_at=clock_timestamp()-interval '1 second' where event_id="+literal(id));
  const crash=()=>sql("update tfk_stripe_sandbox.bindings set lease_until=clock_timestamp()-interval '1 second'");
  const before=rpcCalls;
  assert.deepEqual(await runSandboxRecoveryOnce({...env,VERCEL_ENV:'production'},rpc,deps.fetcher),{state:'disabled'});
  assert.equal(rpcCalls,before);assert.equal(fetchCalls,0);
  assert.deepEqual(await runSandboxRecoveryOnce(env,async()=>({state:'claimed',fence:'invalid'}),deps.fetcher),{state:'retry_later'});
  assert.equal(fetchCalls,0);
  assert.equal(await readSandboxRecoveryHealth(env,async()=>({dead:1,private:'not allowed'})),null);
  console.log('PASS: disabled and malformed worker inputs fail closed');
  unavailable=true;
  await send(e,503,'retry_later');
  assert.equal(job(e.id).attempts,1);assert.equal(counts(),'1:0');assert.equal(snap(),'none');
  assert.deepEqual(await tick(),{state:'idle'});
  crash();
  assert.deepEqual(await tick(),{state:'retry_later'});
  assert.equal(job(e.id).state,'retry');assert.equal(job(e.id).attempts,2);
  assert.equal(job(e.id).last_failure,'provider_unavailable');
  const stopped=fetchCalls;
  assert.deepEqual(await tick(),{state:'idle'});
  assert.equal(fetchCalls,stopped);
  assert.equal((await signal()).counts.retry,1);
  console.log('PASS: actual worker reports synthetic provider failure and honors backoff');
  unavailable=false;
  advance(e.id);
  assert.deepEqual(await tick(),{state:'recorded'});
  assert.equal(job(e.id).state,'completed');assert.equal(counts(),'1:1');assert.equal(snap(),'active');
  const after=fetchCalls;
  await send(e,200,'duplicate');
  assert.equal(fetchCalls,after);
  console.log('PASS: recovered worker commits receipt and duplicate skips readback');
  const e2=event('evt_dead'+opaque,now()-20);
  unavailable=true;
  await send(e2,503,'retry_later');
  crash();
  for(let i=2;i<=5;i++){
    assert.deepEqual(await tick(),{state:'retry_later'});
    assert.equal(job(e2.id).attempts,i);
    if(i<5)advance(e2.id);
  }
  assert.equal(job(e2.id).state,'dead');
  assert.deepEqual(await tick(),{state:'idle'});
  assert.equal((await signal()).counts.dead,1);
  assert.equal((await signal()).needsAttention,true);
  await send(e2,503,'retry_later');
  assert.equal(job(e2.id).attempts,5);
  console.log('PASS: five-attempt budget, dead-letter and count-only alert');
  assert.equal(sql("select tfk_stripe_sandbox.owner_replay_dead_event("+literal(e2.id)+","+literal(initial.bindingId)+",'provider_recovered')"),'t');
  unavailable=false;
  canonicalStatus='canceled';
  assert.deepEqual(await tick(),{state:'recorded'});
  assert.equal(job(e2.id).attempts,6);assert.equal(job(e2.id).state,'completed');
  assert.equal(snap(),'canceled');
  assert.equal((await signal()).needsAttention,false);
  assert.equal(sql("select count(*) from tfk_stripe_sandbox.recovery_replay_audit"),'1');
  assert.equal(sql("select tfk_stripe_sandbox.owner_replay_dead_event("+literal(e2.id)+","+literal(initial.bindingId)+",'provider_recovered')"),'f');
  console.log('PASS: one audited owner replay recovers only canonical current status');
  assert.equal(subscriptionChecksum(),membershipBefore);
  assert.equal(sql("select count(*) from public.user_subscriptions where user_id="+literal(user)+" and provider='stripe'"),'0');
  console.log('PASS: worker and recovery do not change membership checksum');
} finally {
  sql("delete from auth.users where id="+literal(user));
  assert.equal(counts(),'0:0');
  assert.equal(sql('select count(*) from tfk_stripe_sandbox.bindings'),'0');
  assert.equal(sql('select count(*) from tfk_stripe_sandbox.allowed_users'),'0');
  assert.equal(sql('select count(*) from auth.users'),'0');
  assert.equal(sql('select count(*) from tfk_stripe_sandbox.recovery_jobs'),'0');
  assert.equal(sql('select count(*) from tfk_stripe_sandbox.recovery_replay_audit'),'0');
}
console.log('Signed webhook/retry worker local integration: 6/6 groups passed; all fixtures removed');
