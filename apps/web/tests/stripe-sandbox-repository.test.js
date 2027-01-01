import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createSandboxRepository,sandboxRepositoryConfigured} from '../server/billing/sandbox-repository.ts';
import {prepareSandboxCheckout} from '../server/billing/sandbox-lifecycle.ts';

const user='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const bindingId='11111111-1111-4111-8111-111111111111',reservationId='22222222-2222-4222-8222-222222222222',fence='33333333-3333-4333-8333-333333333333';
const customerId='cus_fixture',sessionId='cs_test_fixture',subscriptionId='sub_fixture';
const now=1798750000000;
const first={state:'claimed',bindingId,reservationId,fence,customerId:null,sessionId:null,
  customerFirstAttemptAt:now-1000,checkoutFirstAttemptAt:now-1000,leaseUntil:now+120000};
const event={eventId:'evt_fixture',created:Math.floor(now/1000),customerId,subscriptionId};
const claimed={state:'claimed',bindingId,reservationId,fence,customerId,sessionId,subscriptionId:null,leaseUntil:now+120000};
const state={bindingId,reservationId,customerId,subscriptionId,status:'active',
  periodStart:new Date(now-1000).toISOString(),periodEnd:new Date(now+86400000).toISOString(),trialEnd:null,cancelAtPeriodEnd:false};
const host='thefatkiller-web-git-owner-phase3-stripe-sandbox-projects-tam.vercel.app';
const env={VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'owner/phase3-stripe-sandbox',VERCEL_BRANCH_URL:host,
  TFK_STRIPE_SANDBOX_ORIGIN:'https://'+host,NEXT_PUBLIC_SUPABASE_URL:'https://nxppfepdgvevlmthzacc.supabase.co',
  TFK_STRIPE_SANDBOX_ENABLED:'true',TFK_STRIPE_SANDBOX_DB_ENABLED:'true',
  TFK_STRIPE_SANDBOX_SECRET_KEY:'sk_test_MOCKNOTAREALKEY12345',TFK_STRIPE_SANDBOX_WEBHOOK_SECRET:'whsec_MOCKNOTAREALSECRET12345',
  TFK_STRIPE_SANDBOX_PREMIUM_PRICE_ID:'price_mock',TFK_STRIPE_SANDBOX_PORTAL_CONFIGURATION_ID:'bpc_mock',
  TFK_STRIPE_SANDBOX_DB_SERVICE_KEY:'MOCKNOTAREALDBSERVICECREDENTIAL12345'};
const fargs={p_binding:bindingId,p_reservation:reservationId,p_fence:fence};
function mock(...values) {
  const calls=[];
  return {calls,repo:createSandboxRepository(async(name,args)=>{calls.push({name,args});assert.ok(values.length);const x=values.shift();if(x instanceof Error)throw x;return x;})};
}
test('storage is disabled outside the dedicated test branch, exact stage URL, explicit two flags and separate key',()=>{
  assert.equal(sandboxRepositoryConfigured(env),true);
  for(const patch of [{VERCEL_ENV:'production'},{VERCEL_GIT_COMMIT_REF:'owner/phase2-integrated-qa'},{NEXT_PUBLIC_SUPABASE_URL:'https://other.invalid'},
    {SUPABASE_URL:'https://other.invalid'},{TFK_STRIPE_SANDBOX_DB_ENABLED:undefined},{TFK_STRIPE_SANDBOX_ENABLED:undefined},
    {TFK_STRIPE_SANDBOX_DB_SERVICE_KEY:undefined},{TFK_STRIPE_SANDBOX_DB_SERVICE_KEY:env.TFK_STRIPE_SANDBOX_SECRET_KEY},
    {NEXT_PUBLIC_SUPABASE_ANON_KEY:env.TFK_STRIPE_SANDBOX_DB_SERVICE_KEY}]) assert.equal(sandboxRepositoryConfigured({...env,...patch}),false);
});
test('server factory is server-only, guarded and uses only the separately configured key, with bounded nonredirecting requests',()=>{
  const s=readFileSync(new URL('../server/billing/sandbox-repository-server.ts',import.meta.url),'utf8');
  assert.match(s,/import 'server-only'/);assert.match(s,/if \(!sandboxRepositoryConfigured\(env\)\) return null/);
  assert.match(s,/createClient\(env.NEXT_PUBLIC_SUPABASE_URL!, env.TFK_STRIPE_SANDBOX_DB_SERVICE_KEY!/);
  assert.match(s,/persistSession:false,autoRefreshToken:false,detectSessionInUrl:false/);
  assert.match(s,/redirect:'error',cache:'no-store'/);
  assert.match(s,/abortSignal\(AbortSignal.timeout\(8000\)\)/);
});
test('mock checkout orchestration uses exact claims and allowlisted RPC argument maps, never URL',async()=>{
  const m=mock({...first,raw:'must not propagate'},true,true,true);
  const url='https://checkout.stripe.com/c/pay/mock';
  const open={status:'open',sessionId,subscriptionId:null,expiresAt:new Date(now+600000).toISOString(),url};
  const provider={createCustomer:async()=>customerId,createCheckout:async()=>open,fetchCheckout:async()=>open};
  assert.deepEqual(await prepareSandboxCheckout(user,m.repo,provider,()=>now),{state:'open',url});
  assert.deepEqual(m.calls,[
    {name:'tfk_sandbox_claim_checkout',args:{p_user_id:user}},
    {name:'tfk_sandbox_attach_customer',args:{...fargs,p_customer:customerId}},
    {name:'tfk_sandbox_attach_session',args:{...fargs,p_session:sessionId}},
    {name:'tfk_sandbox_record_checkout',args:{...fargs,p_session:sessionId,p_state:'open',p_expires_at:open.expiresAt,p_subscription:null}},
  ]);
});
test('unknown or malformed claim state fails closed and strips extra fields',async()=>{
  for(const data of [null,{}, {state:'unexpected'}, {...first,sessionId:'cs_live_wrong'}, {...first,leaseUntil:'invalid'}, {...first,sessionId}]) {
    const m=mock(data);await assert.rejects(()=>m.repo.claimForVerifiedSyntheticUser(user),/could not be verified/);
  }
  const m=mock({...first,privatePayload:'ignored'});assert.deepEqual(await m.repo.claimForVerifiedSyntheticUser(user),first);
});
test('bad principals and live IDs are denied without storage calls',async()=>{
  const m=mock();assert.deepEqual(await m.repo.claimForVerifiedSyntheticUser('invalid'),{state:'denied'});
  assert.equal(await m.repo.attachSession(first,'cs_live_fixture'),false);
  assert.equal(await m.repo.attachCustomer(first,'invalid'),false);
  assert.deepEqual(await m.repo.claimVerifiedEvent({...event,eventId:'invalid'}),{state:'denied'});
  assert.equal(m.calls.length,0);
});
test('verified event claim and canonical reconciliation pass only normalized identity and state fields',async()=>{
  const m=mock({...claimed,raw:'ignored'},true);const result=await m.repo.claimVerifiedEvent({...event,raw:'ignored'});
  assert.deepEqual(result,claimed);assert.equal(await m.repo.recordCanonicalSubscription(result,event,{...state,url:'not persisted'}),true);
  assert.deepEqual(m.calls,[
    {name:'tfk_sandbox_claim_event',args:{p_event:event.eventId,p_created:event.created,p_customer:customerId,p_subscription:subscriptionId}},
    {name:'tfk_sandbox_record_subscription',args:{...fargs,p_event:event.eventId,p_created:event.created,p_customer:customerId,p_session:sessionId,p_subscription:subscriptionId,p_status:'active',
      p_period_start:state.periodStart,p_period_end:state.periodEnd,p_trial_end:null,p_cancel_at_period_end:false}},
  ]);
});
test('reconciliation rejects cross-binding, missing trial end and inconsistent period without a write',async()=>{
  const m=mock();
  for(const patch of [{bindingId:user},{customerId:'cus_other'},{subscriptionId:'sub_other'},{periodEnd:state.periodStart},{status:'trialing'}])
    assert.equal(await m.repo.recordCanonicalSubscription(claimed,event,{...state,...patch}),false);
  assert.equal(m.calls.length,0);
});
test('RPC failures and nonboolean acknowledgements never leak payloads or return success',async()=>{
  for(const result of [new Error('private fixture response'),'true',null]) {
    const m=mock(result);
    await assert.rejects(()=>m.repo.attachCustomer(first,customerId),{message:'Sandbox storage request could not be verified.'});
  }
  const m=mock(false);assert.equal(await m.repo.attachCustomer(first,customerId),false);
});
