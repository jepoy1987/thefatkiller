// Local-only integration of the existing disconnected HTTP/repository helpers
// with genuine service-role SQL RPCs and mock Stripe responses. NO network.
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { sandboxWebhookHttp } from '../../apps/web/server/billing/sandbox-http.ts';
import { createSandboxRepository } from '../../apps/web/server/billing/sandbox-repository.ts';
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
  'tfk_sandbox_record_checkout','tfk_sandbox_claim_event','tfk_sandbox_record_subscription']);
let rpcCalls=0, fetchCalls=0;
const repository=createSandboxRepository(async(name,args)=>{
  assert.ok(names.has(name));
  for(const k of Object.keys(args)) assert.match(k,/^p_[a-z_]+$/);
  rpcCalls++;
  return JSON.parse(sql('begin; set local role service_role; select to_jsonb(public.'+name+'('+
    Object.entries(args).map(([k,v])=>k+'=>'+literal(v)).join(',')+')); commit;'));
});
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
  const before=rpcCalls;
  await send(e,400,'invalid_signature',true);
  assert.equal(rpcCalls,before);assert.equal(fetchCalls,0);assert.equal(counts(),'0:0');
  console.log('PASS: forged signature never enters durable store');
  unavailable=true;
  await send(e,503,'retry_later');
  assert.equal(counts(),'1:0');assert.equal(snap(),'none');
  const calls=fetchCalls;
  await send(e,503,'retry_later');
  assert.equal(fetchCalls,calls);assert.equal(counts(),'1:0');
  console.log('PASS: provider failure and in-flight retry do not acknowledge receipt');
  sql("update tfk_stripe_sandbox.bindings set lease_until=clock_timestamp()-interval '1 second'");
  unavailable=false;
  await send(e,200,'recorded');
  assert.equal(counts(),'1:1');assert.equal(snap(),'active');
  const after=fetchCalls;
  await send(e,200,'duplicate');
  assert.equal(fetchCalls,after);assert.equal(counts(),'1:1');
  console.log('PASS: expired lease retry commits once; redelivery skips provider');
  canonicalStatus='canceled';
  await send(event('evt_older'+opaque,e.created-20,'active'),200,'recorded');
  assert.equal(snap(),'canceled');assert.equal(counts(),'2:2');
  console.log('PASS: older event fetches canonical cancellation, not event snapshot');
  canonicalStatus='active';
  await send(event('evt_stale'+opaque,e.created+1,'active'),503,'retry_later');
  assert.equal(counts(),'3:2');assert.equal(snap(),'canceled');
  console.log('PASS: terminal canceled snapshot cannot resurrect');
  assert.equal(sql("select count(*) from public.user_subscriptions where user_id="+literal(user)+" and provider='stripe'"),'0');
  assert.equal(subscriptionChecksum(),membershipBefore);
  console.log('PASS: signed synthetic event flow creates no Stripe entitlement');
} finally {
  sql("delete from auth.users where id="+literal(user));
  assert.equal(counts(),'0:0');
  assert.equal(sql('select count(*) from tfk_stripe_sandbox.bindings'),'0');
  assert.equal(sql('select count(*) from tfk_stripe_sandbox.allowed_users'),'0');
  assert.equal(sql('select count(*) from auth.users'),'0');
}
console.log('Signed synthetic HTTP-to-SQL integration: 6/6 groups passed; all fixtures removed');
