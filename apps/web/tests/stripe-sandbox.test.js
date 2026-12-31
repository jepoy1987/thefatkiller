import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import {
  createStripeSandbox, readStripeSandboxEvent, stripeSandboxConfigured,
  MAX_STRIPE_WEBHOOK_BYTES, STRIPE_SANDBOX_API_VERSION,
} from '../server/billing/stripe-sandbox.ts';

const branchHost = 'thefatkiller-web-git-owner-phase3-stripe-sandbox-projects-tam.vercel.app';
const env = {
  VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'owner/phase3-stripe-sandbox',
  VERCEL_BRANCH_URL: branchHost, TFK_STRIPE_SANDBOX_ORIGIN: 'https://' + branchHost,
  NEXT_PUBLIC_SUPABASE_URL: 'https://nxppfepdgvevlmthzacc.supabase.co',
  TFK_STRIPE_SANDBOX_ENABLED: 'true', TFK_STRIPE_SANDBOX_SECRET_KEY: 'sk_test_MOCKNOTAREALKEY12345',
  TFK_STRIPE_SANDBOX_WEBHOOK_SECRET: 'whsec_MOCKNOTAREALSECRET12345',
  TFK_STRIPE_SANDBOX_PREMIUM_PRICE_ID: 'price_mockPremium',
  TFK_STRIPE_SANDBOX_PORTAL_CONFIGURATION_ID: 'bpc_mock',
};
const binding = { bindingId: '11111111-1111-4111-8111-111111111111', customerId: 'cus_mock' };
const reservation = '22222222-2222-4222-8222-222222222222';
const now = 1798743600;
const future = now + 86400;
const customer = { object: 'customer', id: binding.customerId, livemode: false, metadata: { tfk_sandbox_binding: binding.bindingId } };
const price = { object: 'price', id: env.TFK_STRIPE_SANDBOX_PREMIUM_PRICE_ID, livemode: false, active: true, type: 'recurring', unit_amount: 100, recurring: { interval: 'month', usage_type: 'licensed' } };
const checkout = { object: 'checkout.session', id: 'cs_test_mock', livemode: false, mode: 'subscription', customer: binding.customerId, client_reference_id: binding.bindingId, expires_at: now + 3600, status: 'open', subscription:null, metadata:{tfk_sandbox_binding:binding.bindingId,tfk_sandbox_reservation:reservation}, url: 'https://checkout.stripe.com/c/pay/cs_test_mock' };
const portalConfig = { object:'billing_portal.configuration', id:'bpc_mock', livemode:false, active:true, features: { subscription_update: { enabled:false }, subscription_cancel: { enabled:true, mode:'at_period_end' }, subscription_pause: { enabled:false } } };
const portal = { object:'billing_portal.session', id:'bps_mock', customer:binding.customerId, configuration:'bpc_mock', livemode:false, url:'https://billing.stripe.com/p/session?secret=test_mock' };
const subscription = { object:'subscription', id:'sub_mock', livemode:false, customer:binding.customerId, metadata:{...customer.metadata,tfk_sandbox_reservation:reservation}, status:'active', current_period_start:now, current_period_end:future, cancel_at:null, cancel_at_period_end:false, trial_end:null, pause_collection:null, items:{ data:[{ price, quantity:1 }], has_more:false } };
const event = { object:'event', id:'evt_mock', api_version:STRIPE_SANDBOX_API_VERSION, livemode:false, created:now, type:'customer.subscription.updated', data:{ object:subscription } };
const bytes = x => Buffer.from(JSON.stringify(x));
const sig = (b,t=now,key=env.TFK_STRIPE_SANDBOX_WEBHOOK_SECRET) => 't='+t+',v1='+createHmac('sha256',key).update(t+'.').update(b).digest('hex');
function fake(...results) {
  const calls = [];
  const fetcher = async (target, opts) => {
    const u = new URL(target);
    assert.equal(u.origin,'https://api.stripe.com');
    assert.equal(opts.redirect,'error');
    assert.equal(opts.cache,'no-store');
    assert.equal(opts.headers.Authorization,'Bearer '+env.TFK_STRIPE_SANDBOX_SECRET_KEY);
    assert.equal(opts.headers['Stripe-Version'], STRIPE_SANDBOX_API_VERSION);
    calls.push({ path:u.pathname, method:opts.method, fields:Object.fromEntries(opts.body ?? []), key:opts.headers['Idempotency-Key'] });
    assert.ok(results.length,'unexpected provider request');
    const r = results.shift();
    if (r instanceof Error) throw r;
    return r instanceof Response ? r : Response.json(r);
  };
  return { calls, adapter: createStripeSandbox(env,fetcher) };
}
test('requires exact isolated preview, owner branch, server flags, sandbox key and origin', () => {
  assert.equal(stripeSandboxConfigured(env), true);
  for (const patch of [
    { VERCEL_ENV:'production' }, { VERCEL_ENV:'development' }, { VERCEL_ENV:undefined },
    { VERCEL_GIT_COMMIT_REF:'main' }, { NEXT_PUBLIC_SUPABASE_URL:'https://another.supabase.co' },
    { SUPABASE_URL:'https://another.supabase.co' }, { TFK_STRIPE_SANDBOX_ENABLED:'1' },
    { TFK_STRIPE_SANDBOX_SECRET_KEY:'sk_live_MOCKNOTAREAL123456' },
    { TFK_STRIPE_SANDBOX_WEBHOOK_SECRET:'' }, { TFK_STRIPE_SANDBOX_PREMIUM_PRICE_ID:'price_/../other' },
    { TFK_STRIPE_SANDBOX_PORTAL_CONFIGURATION_ID:undefined }, { TFK_STRIPE_SANDBOX_ORIGIN:'https://app.thefatkiller.com' },
    { VERCEL_BRANCH_URL:'attacker.example', TFK_STRIPE_SANDBOX_ORIGIN:'https://attacker.example' },
  ]) {
    assert.equal(createStripeSandbox({...env,...patch},()=>{throw Error('unexpected call')}), null);
  }
});
test('signature verified on raw bytes including rotation, checks exact version and sandbox mode', () => {
  const b=bytes(event);
  assert.deepEqual(readStripeSandboxEvent(env,b,sig(b)+',v1='+'0'.repeat(64),now),{eventId:'evt_mock',created:now,subscriptionId:'sub_mock',customerId:binding.customerId});
  for (const extra of [{livemode:true},{api_version:'2025-01-01'},{account:'acct_other'},{context:'other'},{id:'bad'}]) {
    const raw=bytes({...event,...extra});
    assert.throws(()=>readStripeSandboxEvent(env,raw,sig(raw),now),/could not be verified/);
  }
});
test('rejects altered, stale, future, invalid, duplicate timestamp, unsigned and oversized bodies', () => {
  const b=bytes(event);
  for (const signature of [sig(b,now-301),sig(b,now+301),sig(b,now,'wrong'),sig(b)+',t='+now,'', 'a'.repeat(2049)]) {
    assert.throws(()=>readStripeSandboxEvent(env,b,signature,now));
  }
  assert.throws(()=>readStripeSandboxEvent(env,Buffer.concat([b,Buffer.from(' ')]),sig(b),now));
  const large=Buffer.alloc(MAX_STRIPE_WEBHOOK_BYTES+1);
  assert.throws(()=>readStripeSandboxEvent(env,large,sig(large),now));
  const nonJson=Buffer.from('invalid');
  assert.throws(()=>readStripeSandboxEvent(env,nonJson,sig(nonJson),now));
  assert.throws(()=>readStripeSandboxEvent({...env,VERCEL_ENV:'production'},b,sig(b),now));
});
test('checkout return is not entitlement evidence; only signed known event references handled', () => {
  const checkoutEvent={...event,type:'checkout.session.completed',data:{object:{...checkout,subscription:'sub_mock',payment_status:'paid'}}};
  const invoiceEvent={...event,type:'invoice.payment_failed',data:{object:{object:'invoice',livemode:false,customer:'cus_mock',subscription:'sub_mock'}}};
  for (const e of [checkoutEvent,invoiceEvent]) {
    const b=bytes(e); assert.equal(readStripeSandboxEvent(env,b,sig(b),now).subscriptionId,'sub_mock');
    assert.equal('status' in readStripeSandboxEvent(env,b,sig(b),now),false);
  }
  const ignored=bytes({...event,type:'payment_intent.succeeded'});
  assert.equal(readStripeSandboxEvent(env,ignored,sig(ignored),now),null);
  const forged=bytes({...event,data:{object:{...subscription,livemode:true}}});
  assert.throws(()=>readStripeSandboxEvent(env,forged,sig(forged),now));
});
test('creates test customer with opaque idempotent binding and no email or health data', async()=>{
  const {adapter,calls}=fake(customer);
  assert.equal(await adapter.createCustomer(binding.bindingId),binding.customerId);
  assert.deepEqual(calls,[{path:'/v1/customers',method:'POST',fields:{'metadata[tfk_sandbox_binding]':binding.bindingId},key:'tfk-sandbox-customer-'+binding.bindingId}]);
});
test('checkout verifies bound customer and active recurring test price, server-selects one Premium item',async()=>{
  const {adapter,calls}=fake(customer,price,checkout);
  const out=await adapter.createCheckout(binding,reservation);
  assert.equal(out.sessionId,'cs_test_mock');
  assert.equal(out.url,checkout.url);
  assert.equal(calls[0].method,'GET'); assert.equal(calls[1].path,'/v1/prices/price_mockPremium');
  const call=calls[2];
  assert.equal(call.key,'tfk-sandbox-checkout-'+reservation);
  assert.deepEqual(call.fields,{
    mode:'subscription',customer:binding.customerId,client_reference_id:binding.bindingId,
    'metadata[tfk_sandbox_binding]':binding.bindingId,'subscription_data[metadata][tfk_sandbox_binding]':binding.bindingId,
    'metadata[tfk_sandbox_reservation]':reservation,'subscription_data[metadata][tfk_sandbox_reservation]':reservation,
    'line_items[0][price]':'price_mockPremium','line_items[0][quantity]':'1','payment_method_types[0]':'card',
    success_url:env.TFK_STRIPE_SANDBOX_ORIGIN+'/settings/billing?checkout=returned',
    cancel_url:env.TFK_STRIPE_SANDBOX_ORIGIN+'/settings/billing?checkout=canceled',
  });
});
test('checkout rejects wrong customer, invalid reservation, live/unmapped price and evil hosted URL',async()=>{
  for (const [responses,count] of [
    [[{...customer,metadata:{tfk_sandbox_binding:reservation}}],1],
    [[customer,{...price,livemode:true}],2],
    [[customer,{...price,type:'one_time'}],2],
    [[customer,{...price,unit_amount:0}],2],
    [[customer,price,{...checkout,url:'https://checkout.stripe.com.attacker.example/c/pay/mock'}],3],
    [[customer,price,{...checkout,id:'cs_live_mock'}],3],
  ]) {const {adapter,calls}=fake(...responses);await assert.rejects(adapter.createCheckout(binding,reservation));assert.equal(calls.length,count);}
  const {adapter,calls}=fake();
  await assert.rejects(adapter.createCheckout(binding,'invalid'));
  await assert.rejects(adapter.createCheckout({...binding,customerId:'cus_../../other'},reservation));
  assert.equal(calls.length,0);
});
test('portal validates customer and explicit cancel-at-period-end configuration; refuses plan changes',async()=>{
  const {adapter,calls}=fake(customer,portalConfig,portal);
  assert.equal(await adapter.createPortal(binding,reservation),portal.url);
  assert.equal(calls[2].fields.configuration,'bpc_mock');
  assert.equal(calls[2].fields.return_url,env.TFK_STRIPE_SANDBOX_ORIGIN+'/settings/billing');
  for (const patch of [{subscription_update:{enabled:true}},{subscription_cancel:{enabled:true,mode:'immediately'}},{subscription_pause:{enabled:true}}]) {
    const {adapter:a,calls:c}=fake(customer,{...portalConfig,features:{...portalConfig.features,...patch}});
    await assert.rejects(a.createPortal(binding,reservation)); assert.equal(c.length,2);
  }
});
test('canonical lifecycle mapping preserves cancel-at-period-end, safely downgrades all ineligible states',async()=>{
  for (const [status,expected] of [['active','active'],['trialing','trialing'],['past_due','past_due'],['canceled','canceled'],['incomplete','incomplete'],['incomplete_expired','expired'],['unpaid','expired'],['paused','expired']]) {
    const {adapter,calls}=fake({...subscription,status,trial_end: status==='trialing'?future:null,cancel_at_period_end:true});
    const state=await adapter.fetchSubscription(binding,reservation,'sub_mock');
    assert.equal(state.status,expected);
    assert.equal(state.cancelAtPeriodEnd,true);
    assert.equal(state.periodEnd,new Date(future*1000).toISOString());
    assert.equal(calls[0].path,'/v1/subscriptions/sub_mock');
  }
});
test('canonical wrong binding, wrong customer, wrong subscription, unknown state or missing period deny',async()=>{
  for (const patch of [{metadata:{}},{customer:'cus_other'},{id:'sub_other'},{status:'unknown'},{current_period_end:null},{livemode:true}]) {
    const {adapter}=fake({...subscription,...patch});
    await assert.rejects(adapter.fetchSubscription(binding,reservation,'sub_mock'));
  }
});
test('unknown price, extra item, collection pause and missing trial end cannot grant Premium',async()=>{
  for (const patch of [
    {items:{data:[{quantity:1,price:{...price,id:'price_other'}}],has_more:false}},
    {items:{data:[{quantity:1,price},{quantity:1,price}],has_more:false}},
    {items:{data:[{quantity:2,price}],has_more:false}},
    {pause_collection:{behavior:'void'}},{status:'trialing',trial_end:null},
  ]) {
    const {adapter}=fake({...subscription,...patch});
    assert.equal((await adapter.fetchSubscription(binding,reservation,'sub_mock')).status,'expired');
  }
});
test('provider errors are sanitized, no retry storm or fallback to live; same reservation reuses idempotency key',async()=>{
  for (const failure of [new Error('private_provider_error'),new Response('PRIVATE_PROVIDER_PAYLOAD',{status:500}),new Response('bad JSON')]) {
    const {adapter,calls}=fake(failure);
    await assert.rejects(adapter.createCustomer(binding.bindingId), {message:'Sandbox billing request could not be verified.'});
    assert.equal(calls.length,1);
  }
  const {adapter,calls}=fake(customer,customer);
  await adapter.createCustomer(binding.bindingId);await adapter.createCustomer(binding.bindingId);
  assert.equal(calls[0].key,calls[1].key);
});

test('retrieves and validates exact bound checkout; terminal states do not disclose hosted URLs', async()=>{
  const {adapter,calls}=fake(checkout,{...checkout,status:'complete',subscription:'sub_mock'}, {...checkout,status:'expired'});
  assert.equal((await adapter.fetchCheckout(binding,reservation,'cs_test_mock')).status,'open');
  assert.deepEqual(await adapter.fetchCheckout(binding,reservation,'cs_test_mock'), {
    sessionId:checkout.id,expiresAt:new Date(checkout.expires_at*1000).toISOString(),status:'complete',subscriptionId:'sub_mock'
  });
  assert.equal('url' in await adapter.fetchCheckout(binding,reservation,'cs_test_mock'),false);
  assert.ok(calls.every(c=>c.path==='/v1/checkout/sessions/cs_test_mock'&&c.method==='GET'));
});
test('wrong reservation, foreign session, inconsistent completion and live mode fail closed', async()=>{
  for (const patch of [{metadata:customer.metadata},{id:'cs_test_other'},{status:'complete'},{status:'expired',subscription:'sub_mock'},{livemode:true}]) {
    const {adapter}=fake({...checkout,...patch});
    await assert.rejects(adapter.fetchCheckout(binding,reservation,'cs_test_mock'));
  }
  const {adapter}=fake({...subscription,metadata:customer.metadata});
  await assert.rejects(adapter.fetchSubscription(binding,reservation,'sub_mock'));
});
