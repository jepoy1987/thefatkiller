import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {reconcileSandboxWebhook} from '../server/billing/sandbox-reconciliation.ts';
import {STRIPE_SANDBOX_API_VERSION,MAX_STRIPE_WEBHOOK_BYTES} from '../server/billing/stripe-sandbox.ts';

const host='thefatkiller-web-git-owner-phase3-stripe-sandbox-projects-tam.vercel.app';
const env={
  VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'owner/phase3-stripe-sandbox',
  VERCEL_BRANCH_URL:host,TFK_STRIPE_SANDBOX_ORIGIN:'https://'+host,
  NEXT_PUBLIC_SUPABASE_URL:'https://nxppfepdgvevlmthzacc.supabase.co',
  TFK_STRIPE_SANDBOX_ENABLED:'true',TFK_STRIPE_SANDBOX_SECRET_KEY:'sk_test_MOCKNOTAREALKEY12345',
  TFK_STRIPE_SANDBOX_WEBHOOK_SECRET:'whsec_MOCKNOTAREALSECRET12345',
  TFK_STRIPE_SANDBOX_PREMIUM_PRICE_ID:'price_mockPremium',TFK_STRIPE_SANDBOX_PORTAL_CONFIGURATION_ID:'bpc_mock',
};
const now=1798750000000,seconds=Math.floor(now/1000);
const bindingId='11111111-1111-4111-8111-111111111111',reservationId='22222222-2222-4222-8222-222222222222',fence='33333333-3333-4333-8333-333333333333';
const customerId='cus_mock',sessionId='cs_test_mock',subscriptionId='sub_mock';
const metadata={tfk_sandbox_binding:bindingId,tfk_sandbox_reservation:reservationId};
const checkout={object:'checkout.session',livemode:false,id:sessionId,mode:'subscription',customer:customerId,
  client_reference_id:bindingId,metadata,expires_at:seconds+600,status:'complete',subscription:subscriptionId};
const price={id:env.TFK_STRIPE_SANDBOX_PREMIUM_PRICE_ID,livemode:false,type:'recurring'};
const subscription={object:'subscription',livemode:false,id:subscriptionId,customer:customerId,metadata,
  status:'active',current_period_start:seconds-100,current_period_end:seconds+86400,
  cancel_at_period_end:false,cancel_at:null,trial_end:null,pause_collection:null,items:{data:[{price,quantity:1}],has_more:false}};
const event={object:'event',id:'evt_mock',livemode:false,api_version:STRIPE_SANDBOX_API_VERSION,
  created:seconds-50,type:'customer.subscription.updated',data:{object:{...subscription,status:'trialing'}}};
const serialize=e=>Buffer.from(JSON.stringify(e));
const sign=(bytes,t=seconds)=>'t='+t+',v1='+createHmac('sha256',env.TFK_STRIPE_SANDBOX_WEBHOOK_SECRET).update(t+'.').update(bytes).digest('hex');
function setup({claimPatch={},responses=[checkout,subscription],claimResult,clock=()=>now}={}){
  const calls=[],saved=[],claim={state:'claimed',bindingId,reservationId,fence,customerId,sessionId,subscriptionId:null,leaseUntil:now+120000,...claimPatch};
  const repo={
    async claimVerifiedEvent(e){calls.push('claim');assert.deepEqual(Object.keys(e).sort(),['created','customerId','eventId','subscriptionId']);return claimResult??claim;},
    async recordCanonicalSubscription(c,e,s){calls.push('record');assert.equal(c.fence,fence);assert.equal(e.subscriptionId,subscriptionId);saved.push(s);return true;},
  };
  const fetcher=async(target,opts)=>{
    const u=new URL(target);assert.equal(u.origin,'https://api.stripe.com');assert.equal(opts.method,'GET');assert.equal(opts.redirect,'error');assert.equal(opts.cache,'no-store');
    calls.push(u.pathname);assert.ok(responses.length,'unexpected fetch');const result=responses.shift();if(result instanceof Error)throw result;return result instanceof Response?result:Response.json(result);
  };
  return {repo,calls,saved,run:(e=event,b=serialize(e),sig=sign(b),config=env)=>reconcileSandboxWebhook(config,b,sig,repo,fetcher,clock)};
}
test('disabled configuration makes no repository or provider calls',async()=>{
  const s=setup();const b=serialize(event);
  for(const patch of [{VERCEL_ENV:'production'},{VERCEL_GIT_COMMIT_REF:'owner/phase2-integrated-qa'},{TFK_STRIPE_SANDBOX_ENABLED:undefined}])
    assert.deepEqual(await s.run(event,b,sign(b),{...env,...patch}),{state:'disabled'});
  assert.deepEqual(s.calls,[]);
});
test('invalid signature, stale signature, oversized body and signed live-event are rejected before storage',async()=>{
  const s=setup();const b=serialize(event);
  assert.deepEqual(await s.run(event,b,'invalid'),{state:'invalid'});
  assert.deepEqual(await s.run(event,b,sign(b,seconds-301)),{state:'invalid'});
  const huge=Buffer.alloc(MAX_STRIPE_WEBHOOK_BYTES+1);
  assert.deepEqual(await s.run(event,huge,sign(huge)),{state:'invalid'});
  assert.deepEqual(await s.run({...event,livemode:true}),{state:'invalid'});
  assert.deepEqual(s.calls,[]);
});
test('authenticated unrelated event is ignored without claiming any state',async()=>{
  const s=setup();assert.deepEqual(await s.run({...event,type:'customer.updated'}),{state:'ignored'});assert.deepEqual(s.calls,[]);
});
test('only an already durably processed event is acknowledged as duplicate',async()=>{
  const s=setup({claimResult:{state:'duplicate'}});assert.deepEqual(await s.run(),{state:'duplicate'});assert.deepEqual(s.calls,['claim']);
});
test('unknown customer, denied account and occupied per-binding fencing require retry or reconciliation',async()=>{
  for(const state of ['unbound','denied','busy']){
    const s=setup({claimResult:{state}});assert.deepEqual(await s.run(),{state:'retry_later'});assert.deepEqual(s.calls,['claim']);
  }
});
test('mismatched stored binding, subscription, invalid session or expired fence never fetches Stripe',async()=>{
  for(const claimPatch of [{customerId:'cus_other'},{subscriptionId:'sub_other'},{sessionId:'cs_live_mock'},{leaseUntil:now+1000},{fence:'bad'}]){
    const s=setup({claimPatch});assert.deepEqual(await s.run(),{state:'retry_later'});assert.deepEqual(s.calls,['claim']);
  }
});
test('reads exact stored checkout and current subscription, ignoring the event status entirely',async()=>{
  const s=setup();assert.deepEqual(await s.run(),{state:'recorded'});
  assert.deepEqual(s.calls,['claim','/v1/checkout/sessions/cs_test_mock','/v1/subscriptions/sub_mock','record']);
  assert.equal(s.saved[0].status,'active');assert.equal(s.saved[0].subscriptionId,subscriptionId);
  assert.deepEqual(Object.keys(s.saved[0]).sort(),['bindingId','cancelAtPeriodEnd','customerId','periodEnd','periodStart','reservationId','status','subscriptionId','trialEnd']);
});
test('out-of-order event fetches current cancellation, never resurrects the older status',async()=>{
  const s=setup({responses:[checkout,{...subscription,status:'canceled'}]});
  const older={...event,created:seconds-86400,data:{object:{...subscription,status:'active'}}};
  assert.deepEqual(await s.run(older),{state:'recorded'});assert.equal(s.saved[0].status,'canceled');
});
test('incomplete or mismatched checkout must not attach a subscription from the signed event',async()=>{
  for(const response of [{...checkout,status:'open',subscription:null,url:'https://checkout.stripe.com/c/pay/mock'},{...checkout,subscription:'sub_foreign'},{...checkout,metadata:{...metadata,tfk_sandbox_reservation:'other'}}]){
    const s=setup({responses:[response]});assert.deepEqual(await s.run(),{state:'retry_later'});
    assert.deepEqual(s.calls,['claim','/v1/checkout/sessions/cs_test_mock']);assert.deepEqual(s.saved,[]);
  }
});
test('provider failure, mismatched canonical subscription and stale fence never acknowledge success',async()=>{
  for(const response of [new Error('private payload'),{...subscription,customer:'cus_other'}]){
    const s=setup({responses:[checkout,response]});assert.deepEqual(await s.run(),{state:'retry_later'});assert.deepEqual(s.saved,[]);
  }
  let n=0;const s=setup({clock:()=>++n<4?now:now+119000});
  assert.deepEqual(await s.run(),{state:'retry_later'});assert.deepEqual(s.saved,[]);
});
test('lost atomic eligibility/fence check or repository failure never reports processed',async()=>{
  for(const record of [async()=>false,async()=>{throw Error('private storage error')}]){
    const s=setup();s.repo.recordCanonicalSubscription=record;
    assert.deepEqual(await s.run(),{state:'retry_later'});
  }
});
test('known bound subscription with unapproved product is recorded as expired, not active',async()=>{
  const s=setup({responses:[checkout,{...subscription,items:{data:[{price:{...price,id:'price_other'},quantity:1}],has_more:false}}]});
  assert.deepEqual(await s.run(),{state:'recorded'});assert.equal(s.saved[0].status,'expired');
});
