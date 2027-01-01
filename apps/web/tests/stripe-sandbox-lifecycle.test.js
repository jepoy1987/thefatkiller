import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareSandboxCheckout } from '../server/billing/sandbox-lifecycle.ts';

const user = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const bindingId = '11111111-1111-4111-8111-111111111111';
const reservationId = '22222222-2222-4222-8222-222222222222';
const fence = '33333333-3333-4333-8333-333333333333';
const now = 1798750000000;
const open = {sessionId:'cs_test_mock',status:'open',subscriptionId:null,expiresAt:new Date(now+600000).toISOString(),url:'https://checkout.stripe.com/c/pay/mock'};
function setup(overrides = {}) {
  const claim = {state:'claimed',bindingId,reservationId,fence,customerId:null,sessionId:null,
    customerFirstAttemptAt:now-1000,checkoutFirstAttemptAt:now-1000,leaseUntil:now+120000,...overrides};
  const calls = [];
  let busy = false;
  const repo = {
    async claimForVerifiedSyntheticUser(id) {
      assert.equal(id,user);
      if (busy) return {state:'busy'};
      busy=true; return {...claim};
    },
    async attachCustomer(c,id) {assert.equal(c.fence,fence); calls.push('attachCustomer');claim.customerId=id;return true;},
    async attachSession(c,id) {assert.equal(c.fence,fence);calls.push('attachSession');claim.sessionId=id;return true;},
    async recordCanonicalState(c,state) {assert.equal(c.fence,fence);assert.equal('url' in state,false); calls.push('record:'+state.status);return true;},
  };
  const provider = {
    async createCustomer(id) {assert.equal(id,bindingId);calls.push('createCustomer');return 'cus_mock';},
    async createCheckout(binding,reservation) {assert.deepEqual(binding,{bindingId,customerId:'cus_mock'});assert.equal(reservation,reservationId);calls.push('createCheckout');return open;},
    async fetchCheckout(binding,reservation,session) {assert.equal(binding.bindingId,bindingId);assert.equal(reservation,reservationId);assert.equal(session,open.sessionId);calls.push('fetchCheckout');return open;},
  };
  return {claim,repo,provider,calls,release:()=>{busy=false;},run:()=>prepareSandboxCheckout(user,repo,provider,()=>now)};
}
test('disabled provider or invalid principal makes no repository or provider request',async()=>{
  const bomb =()=>{throw Error('unexpected call')};
  const repo={claimForVerifiedSyntheticUser:bomb};
  assert.deepEqual(await prepareSandboxCheckout(user,repo,null),{state:'denied'});
  assert.deepEqual(await prepareSandboxCheckout('invalid',repo,{}),{state:'denied'});
});
test('atomic claim contract: concurrent second click cannot create additional checkout; later click reuses canonical session',async()=>{
  const s=setup();
  const [a,b]=await Promise.all([s.run(),s.run()]);
  assert.equal(a.state,'open');assert.equal(b.state,'busy');
  assert.deepEqual(s.calls,['createCustomer','attachCustomer','createCheckout','attachSession','fetchCheckout','record:open']);
  s.release(); assert.equal((await s.run()).state,'open');
  assert.deepEqual(s.calls.slice(6),['fetchCheckout','record:open']);
});
test('ambiguous checkout failure retains reservation; repeat uses same binding and reservation rather than creating another',async()=>{
  const s=setup({customerId:'cus_mock'});
  const real=s.provider.createCheckout;
  s.provider.createCheckout=async (...args)=>{await real(...args);throw Error('private failure');};
  assert.deepEqual(await s.run(),{state:'retry_later'});
  assert.equal(s.claim.sessionId,null);
  s.release();s.provider.createCheckout=real;
  assert.equal((await s.run()).state,'open');
  assert.deepEqual(s.calls,['createCheckout','createCheckout','attachSession','fetchCheckout','record:open']);
});
test('older ambiguity requires explicit reconciliation, not another provider create',async()=>{
  for (const overrides of [{customerFirstAttemptAt:now-24*3600000},{customerId:'cus_mock',checkoutFirstAttemptAt:now-24*3600000},{leaseUntil:now+1000}]) {
    const s=setup(overrides);assert.equal((await s.run()).state,'reconcile');assert.deepEqual(s.calls,[]);
  }
});
test('lost fencing or failed eligibility recheck never returns link',async()=>{
  for (const method of ['attachCustomer','attachSession','recordCanonicalState']) {
    const s=setup();s.repo[method]=async()=>false;
    assert.deepEqual(await s.run(),{state:'retry_later'});
  }
});
test('completed and expired sessions never grant access or disclose a link; only canonical state is recorded',async()=>{
  for (const [status,expected] of [['complete','awaiting_reconciliation'],['expired','expired']]) {
    const s=setup({customerId:'cus_mock',sessionId:open.sessionId});
    s.provider.fetchCheckout=async()=>({...open,status,subscriptionId:status==='complete'?'sub_mock':null});
    assert.deepEqual(await s.run(),{state:expected});
    assert.deepEqual(s.calls,['record:'+status]);
  }
});
test('expired but still open or wrong session is held; never clears ambiguous reservation',async()=>{
  for (const patch of [{expiresAt:new Date(now-1).toISOString()},{sessionId:'cs_test_foreign'}]) {
    const s=setup({customerId:'cus_mock',sessionId:open.sessionId});
    s.provider.fetchCheckout=async()=>({...open,...patch});
    assert.deepEqual(await s.run(),{state:'reconcile'});assert.deepEqual(s.calls,[]);
  }
});
test('repository denies ineligible or deleted member; no provider calls',async()=>{
  for (const state of ['denied','reconcile','busy']) {
    const s=setup();s.repo.claimForVerifiedSyntheticUser=async()=>({state});
    assert.deepEqual(await s.run(),{state});assert.deepEqual(s.calls,[]);
  }
});
