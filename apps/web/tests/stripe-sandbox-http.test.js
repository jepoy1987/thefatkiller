import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { sandboxCheckoutHttp, sandboxWebhookHttp } from '../server/billing/sandbox-http.ts';
import { STRIPE_SANDBOX_API_VERSION, MAX_STRIPE_WEBHOOK_BYTES } from '../server/billing/stripe-sandbox.ts';

const host = 'thefatkiller-web-git-owner-phase3-stripe-sandbox-projects-tam.vercel.app';
const origin = 'https://' + host;
const checkoutUrl = origin + '/api/billing/sandbox/checkout';
const webhookUrl = origin + '/api/billing/sandbox/webhook';
const env = {
  VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'owner/phase3-stripe-sandbox',
  VERCEL_BRANCH_URL: host, TFK_STRIPE_SANDBOX_ORIGIN: origin,
  NEXT_PUBLIC_SUPABASE_URL: 'https://nxppfepdgvevlmthzacc.supabase.co',
  TFK_STRIPE_SANDBOX_ENABLED: 'true', TFK_STRIPE_SANDBOX_DB_ENABLED: 'true',
  TFK_STRIPE_SANDBOX_SECRET_KEY: 'sk_test_MOCKNOTAREALKEY12345',
  TFK_STRIPE_SANDBOX_WEBHOOK_SECRET: 'whsec_MOCKNOTAREALSECRET12345',
  TFK_STRIPE_SANDBOX_PREMIUM_PRICE_ID: 'price_mock',
  TFK_STRIPE_SANDBOX_PORTAL_CONFIGURATION_ID: 'bpc_mock',
  TFK_STRIPE_SANDBOX_DB_SERVICE_KEY: 'MOCKNOTAREALDBSERVICECREDENTIAL12345',
};
const now = 1798750000000, seconds = Math.floor(now / 1000);
const actor = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const event = { object: 'event', id: 'evt_fixture', livemode: false,
  api_version: STRIPE_SANDBOX_API_VERSION, created: seconds - 2,
  type: 'customer.subscription.updated',
  data: { object: { object: 'subscription', id: 'sub_fixture', customer: 'cus_fixture', livemode: false } } };
const raw = Buffer.from(JSON.stringify(event));
const sign = (bytes, timestamp = seconds) => 't=' + timestamp + ',v1=' +
  createHmac('sha256', env.TFK_STRIPE_SANDBOX_WEBHOOK_SECRET).update(timestamp + '.').update(bytes).digest('hex');
function checkout(init = {}, url = checkoutUrl) {
  return new Request(url, {method:'POST', headers:{origin, 'sec-fetch-site':'same-origin'}, ...init});
}
function webhook(bytes = raw, init = {}, url = webhookUrl) {
  return new Request(url, {method:'POST', headers:{'content-type':'application/json','stripe-signature':sign(bytes)}, body:bytes, ...init});
}
function setup({ user = actor, claimState = 'denied', eventState = 'duplicate', repositoryFailure = false } = {}) {
  const calls = [], repo = {
    async claimForVerifiedSyntheticUser(id) { calls.push(['checkout',id]); return {state:claimState}; },
    async claimVerifiedEvent(e) { calls.push(['event',e]); return {state:eventState}; },
    async attachCustomer() { throw Error('unexpected attachment'); },
    async attachSession() { throw Error('unexpected attachment'); },
    async recordCanonicalState() { throw Error('unexpected record'); },
    async recordCanonicalSubscription() { throw Error('unexpected record'); },
  };
  return {calls, deps:{
    getVerifiedUserId: async () => { calls.push('auth'); return user; },
    getRepository: () => { calls.push('repo'); if(repositoryFailure) throw Error('secret exception'); return repo; },
    fetcher: async () => { calls.push('provider'); throw Error('unexpected fetch'); },
    clock: () => now,
  }};
}
async function assertReply(response, status, state) {
  assert.equal(response.status, status);
  assert.deepEqual(await response.json(), {state});
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
}

test('both boundaries fail closed without both exact staging flags; no body/auth/DB/provider use', async () => {
  const s = setup();
  for (const patch of [{VERCEL_ENV:'production'},{VERCEL_GIT_COMMIT_REF:'owner/phase2-integrated-qa'},
    {NEXT_PUBLIC_SUPABASE_URL:'https://another.invalid'},{TFK_STRIPE_SANDBOX_ENABLED:'false'},
    {TFK_STRIPE_SANDBOX_DB_ENABLED:'false'},{TFK_STRIPE_SANDBOX_DB_SERVICE_KEY:undefined}]) {
    await assertReply(await sandboxCheckoutHttp(checkout(), {...env,...patch}, s.deps),404,'unavailable');
    await assertReply(await sandboxWebhookHttp(webhook(), {...env,...patch}, s.deps),404,'unavailable');
  }
  assert.deepEqual(s.calls,[]);
});
test('exact destination, no query, POST only, cross-origin/session mutation denied', async () => {
  const s = setup();
  await assertReply(await sandboxCheckoutHttp(checkout({method:'GET'}),env,s.deps),405,'method_not_allowed');
  await assertReply(await sandboxWebhookHttp(new Request(webhookUrl),env,s.deps),405,'method_not_allowed');
  for (const url of [checkoutUrl+'?user_id=untrusted',checkoutUrl.replace(host,'another.invalid'),origin+'/unexpected']) {
    await assertReply(await sandboxCheckoutHttp(checkout({},url),env,s.deps),404,'unavailable');
  }
  for (const headers of [{},{origin:'https://evil.invalid'},{origin,'sec-fetch-site':'cross-site'}]) {
    await assertReply(await sandboxCheckoutHttp(checkout({headers}),env,s.deps),403,'invalid_origin');
  }
  assert.deepEqual(s.calls,[]);
});
test('checkout accepts no caller payload even with falsely declared empty content length', async () => {
  const s = setup();
  for (const body of ['{"price":"price_other"}','user_id=attacker']) {
    await assertReply(await sandboxCheckoutHttp(checkout({body,headers:{origin,'content-length':'0'}}),env,s.deps),413,'body_too_large');
  }
  await assertReply(await sandboxCheckoutHttp(checkout({headers:{origin,'content-length':'invalid'}}),env,s.deps),400,'invalid_request');
  assert.deepEqual(s.calls,[]);
});
test('checkout uses only verified server user and rejects anonymous or invalid principal before repo', async () => {
  for (const user of [null,'invalid',{toString:()=>actor}]) {
    const s = setup({user});
    await assertReply(await sandboxCheckoutHttp(checkout(),env,s.deps),401,'unauthenticated');
    assert.deepEqual(s.calls,['auth']);
  }
  const s = setup();
  await assertReply(await sandboxCheckoutHttp(checkout(),env,s.deps),403,'denied');
  assert.deepEqual(s.calls,['auth','repo',['checkout',actor]]);
});
test('checkout generic errors and busy/reconcile states no provider details or access grant', async () => {
  const s = setup({repositoryFailure:true});
  await assertReply(await sandboxCheckoutHttp(checkout(),env,s.deps),503,'retry_later');
  for (const [claimState,status,state] of [['busy',409,'busy'],['reconcile',503,'retry_later']]) {
    const other = setup({claimState});
    await assertReply(await sandboxCheckoutHttp(checkout(),env,other.deps),status,state);
    assert.deepEqual(other.calls,['auth','repo',['checkout',actor]]);
  }
});
test('webhook rejects malformed headers, media type, compression or declared oversize before repository', async () => {
  const s = setup();
  const cases=[
    [{'content-type':'text/plain','stripe-signature':sign(raw)},415,'unsupported_media_type'],
    [{'content-type':'application/json; charset="utf-8','stripe-signature':sign(raw)},415,'unsupported_media_type'],
    [{'content-type':'application/json'},400,'invalid_signature'],
    [{'content-type':'application/json','stripe-signature':'x'.repeat(2049)},400,'invalid_signature'],
    [{'content-type':'application/json','stripe-signature':sign(raw),'content-encoding':'gzip'},415,'unsupported_encoding'],
    [{'content-type':'application/json','stripe-signature':sign(raw),'content-length':String(MAX_STRIPE_WEBHOOK_BYTES+1)},413,'body_too_large'],
    [{'content-type':'application/json','stripe-signature':sign(raw),'content-length':String(raw.byteLength+1)},400,'invalid_request'],
  ];
  for(const [headers,status,state] of cases) {
    await assertReply(await sandboxWebhookHttp(webhook(raw,{headers}),env,s.deps),status,state);
  }
  assert.deepEqual(s.calls,[]);
});
test('webhook stops an actually oversized stream even when header lies; cancel source', async () => {
  let canceled=false;
  const stream = new ReadableStream({
    start(c){c.enqueue(new Uint8Array(MAX_STRIPE_WEBHOOK_BYTES));c.enqueue(new Uint8Array(1));},
    cancel(){canceled=true;},
  });
  const s=setup();
  const req=webhook(raw,{body:stream,duplex:'half',headers:{'content-type':'application/json','stripe-signature':sign(raw),'content-length':'1'}});
  await assertReply(await sandboxWebhookHttp(req,env,s.deps),413,'body_too_large');
  assert.equal(canceled,true);
  assert.deepEqual(s.calls,[]);
});
test('webhook stops excessive chunks and aborted or broken streams without initialization', async () => {
  const s=setup();let n=0,canceled=false;
  const stream=new ReadableStream({pull(c){n++;c.enqueue(new Uint8Array(0));},cancel(){canceled=true;}});
  await assertReply(await sandboxWebhookHttp(webhook(raw,{body:stream,duplex:'half'}),env,s.deps),413,'body_too_large');
  assert.ok(n<=2050);assert.equal(canceled,true);
  const ctrl=new AbortController();
  const hanging=new ReadableStream({pull(){return new Promise(()=>{});}});
  const pending=sandboxWebhookHttp(webhook(raw,{body:hanging,duplex:'half', signal:ctrl.signal}),env,s.deps);
  ctrl.abort();
  await assertReply(await pending,408,'request_timeout');
  const broken=new ReadableStream({start(c){c.error(Error('private details'));}});
  await assertReply(await sandboxWebhookHttp(webhook(raw,{body:broken,duplex:'half'}),env,s.deps),400,'invalid_request');
  assert.deepEqual(s.calls,[]);
});
test('webhook signature uses original raw bytes; forged, modified, stale and live events never initialize repository', async () => {
  const s=setup();
  for (const [bytes,signature] of [[raw,'garbage'],[Buffer.concat([raw,Buffer.from(' ')]),sign(raw)],[raw,sign(raw,seconds-301)]]) {
    await assertReply(await sandboxWebhookHttp(webhook(bytes,{headers:{'content-type':'application/json','stripe-signature':signature}}),env,s.deps),400,'invalid_signature');
  }
  const live=Buffer.from(JSON.stringify({...event,livemode:true}));
  await assertReply(await sandboxWebhookHttp(webhook(live),env,s.deps),400,'invalid_signature');
  assert.deepEqual(s.calls,[]);
});
test('valid unrelated signed event ignored without storage or session; duplicate is acknowledged only after repository', async () => {
  const s=setup();
  const ignored=Buffer.from(JSON.stringify({...event,type:'customer.updated'}));
  await assertReply(await sandboxWebhookHttp(webhook(ignored),env,s.deps),200,'ignored');
  assert.deepEqual(s.calls,[]);
  // Whitespace and segmented streaming are significant to the signature.
  const bytes=Buffer.from(' '+JSON.stringify(event)+'\n');
  const stream=new ReadableStream({start(c){c.enqueue(bytes.subarray(0,9));c.enqueue(bytes.subarray(9));c.close();}});
  await assertReply(await sandboxWebhookHttp(webhook(bytes,{body:stream,duplex:'half',headers:{'content-type':'application/json; charset=utf-8','stripe-signature':sign(bytes)}}),env,s.deps),200,'duplicate');
  assert.deepEqual(s.calls,['repo',['event',{eventId:'evt_fixture',created:seconds-2,subscriptionId:'sub_fixture',customerId:'cus_fixture'}]]);
});
test('unbound, busy or denied webhook and dependency failure return retryable non-2xx, never a premature ack', async () => {
  for (const eventState of ['unbound','busy','denied']) {
    const s=setup({eventState});
    await assertReply(await sandboxWebhookHttp(webhook(),env,s.deps),503,'retry_later');
    assert.equal(s.calls.length,2);
  }
  const failure=setup({repositoryFailure:true});
  await assertReply(await sandboxWebhookHttp(webhook(),env,failure.deps),503,'retry_later');
  assert.deepEqual(failure.calls,['repo']);
});
test('authorized checkout returns only canonical open URL, with no caller or provider payload leak', async () => {
  const bindingId='11111111-1111-4111-8111-111111111111';
  const reservationId='22222222-2222-4222-8222-222222222222';
  const fence='33333333-3333-4333-8333-333333333333';
  const sessionId='cs_test_fixture',customerId='cus_fixture';
  const claim={state:'claimed',bindingId,reservationId,fence,sessionId,customerId,
    leaseUntil:now+120000,customerFirstAttemptAt:now-1000,checkoutFirstAttemptAt:now-1000};
  const url='https://checkout.stripe.com/c/pay/mock';
  const calls=[];
  const deps={clock:()=>now,getVerifiedUserId:async()=>actor,getRepository:()=>({
    async claimForVerifiedSyntheticUser(id){assert.equal(id,actor);calls.push('claim');return claim;},
    async recordCanonicalState(c,state){assert.equal(c.fence,fence);assert.equal(state.sessionId,sessionId);assert.equal('url' in state,false);calls.push('record');return true;}
  }),fetcher:async(input,opts)=>{
    assert.equal(input,'https://api.stripe.com/v1/checkout/sessions/'+sessionId);
    assert.equal(opts.method,'GET');calls.push('fetch');
    return Response.json({object:'checkout.session',id:sessionId,livemode:false,mode:'subscription',
      customer:customerId,client_reference_id:bindingId,metadata:{tfk_sandbox_binding:bindingId,tfk_sandbox_reservation:reservationId},
      status:'open',url,subscription:null,expires_at:seconds+300,private:'must not return'});
  }};
  const response=await sandboxCheckoutHttp(checkout(),env,deps);
  assert.equal(response.status,200);
  assert.equal(response.headers.get('cache-control'),'no-store');
  assert.deepEqual(await response.json(),{state:'open',url});
  assert.deepEqual(calls,['claim','fetch','record']);
});
test('webhook reports recorded only after exact canonical commit, negative fence acknowledgement remains retryable', async () => {
  const bindingId='11111111-1111-4111-8111-111111111111';
  const reservationId='22222222-2222-4222-8222-222222222222';
  const fence='33333333-3333-4333-8333-333333333333';
  const customerId='cus_fixture',sessionId='cs_test_fixture',subscriptionId='sub_fixture';
  const metadata={tfk_sandbox_binding:bindingId,tfk_sandbox_reservation:reservationId};
  const claim={state:'claimed',bindingId,reservationId,fence,customerId,sessionId,subscriptionId:null,leaseUntil:now+120000};
  const session={object:'checkout.session',id:sessionId,livemode:false,mode:'subscription',customer:customerId,
    client_reference_id:bindingId,metadata,expires_at:seconds+500,status:'complete',subscription:subscriptionId};
  const subscription={object:'subscription',id:subscriptionId,livemode:false,customer:customerId,metadata,
    status:'active',current_period_start:seconds-20,current_period_end:seconds+1000,cancel_at_period_end:false,trial_end:null,
    items:{has_more:false,data:[{quantity:1,price:{id:env.TFK_STRIPE_SANDBOX_PREMIUM_PRICE_ID,livemode:false,type:'recurring'}}]}};
  for (const acknowledge of [true,false]) {
    const calls=[];
    const deps={clock:()=>now,getVerifiedUserId:async()=>{throw Error('webhook must not authenticate session');},
      getRepository:()=>({async claimVerifiedEvent(){calls.push('claim');return claim;},
        async recordCanonicalSubscription(c,e,s){assert.equal(c.fence,fence);assert.equal(s.status,'active');calls.push('record');return acknowledge;}}),
      fetcher:async(input,opts)=>{assert.equal(opts.method,'GET');calls.push(new URL(input).pathname);
        return Response.json(input.endsWith(sessionId)?session:subscription);}};
    await assertReply(await sandboxWebhookHttp(webhook(),env,deps),acknowledge?200:503,acknowledge?'recorded':'retry_later');
    assert.deepEqual(calls,['claim','/v1/checkout/sessions/'+sessionId,'/v1/subscriptions/'+subscriptionId,'record']);
  }
});
test('stalled stream is timed out by the internal deadline before any dependency access', {timeout:12000}, async()=>{
  let canceled=false;
  const stream=new ReadableStream({pull(){return new Promise(()=>{});},cancel(){canceled=true;}});
  const s=setup();
  await assertReply(await sandboxWebhookHttp(webhook(raw,{body:stream,duplex:'half'}),env,s.deps),408,'request_timeout');
  assert.equal(canceled,true);
  assert.deepEqual(s.calls,[]);
});
