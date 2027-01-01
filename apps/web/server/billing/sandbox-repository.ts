import type { SandboxCheckoutRepository } from './sandbox-lifecycle';
import type { SandboxReconciliationRepository } from './sandbox-reconciliation';
import { stripeSandboxConfigured } from './stripe-sandbox.ts';

type Name = 'tfk_sandbox_claim_checkout' | 'tfk_sandbox_attach_customer' |
  'tfk_sandbox_attach_session' | 'tfk_sandbox_record_checkout' |
  'tfk_sandbox_claim_event' | 'tfk_sandbox_record_subscription';
export type SandboxRpc = (name: Name, args: Record<string, string | number | boolean | null>) => Promise<unknown>;
type Repository = SandboxCheckoutRepository & SandboxReconciliationRepository;
type Claim = Extract<Awaited<ReturnType<Repository['claimForVerifiedSyntheticUser']>>, {state:'claimed'}>;
type EventClaim = Extract<Awaited<ReturnType<Repository['claimVerifiedEvent']>>, {state:'claimed'}>;
type Env = Record<string, string | undefined>;
const uuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
const id = (v: unknown, prefix: string): v is string => typeof v === 'string' && new RegExp('^'+prefix+'[A-Za-z0-9]{1,180}$').test(v);
const ms = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0;
const time = (v: unknown): v is string => typeof v === 'string' && Number.isFinite(Date.parse(v));
const obj = (v: unknown): Record<string, unknown> | null => v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null;
const fail = (): never => { throw new Error('Sandbox storage request could not be verified.'); };

export function sandboxRepositoryConfigured(env: Env): boolean {
  const key = env.TFK_STRIPE_SANDBOX_DB_SERVICE_KEY;
  return stripeSandboxConfigured(env) && env.TFK_STRIPE_SANDBOX_DB_ENABLED === 'true' &&
    !!key && key.length >= 32 && key.trim() === key && key !== env.NEXT_PUBLIC_SUPABASE_ANON_KEY &&
    key !== env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY && key !== env.TFK_STRIPE_SANDBOX_SECRET_KEY &&
    key !== env.TFK_STRIPE_SANDBOX_WEBHOOK_SECRET;
}

function fence(c: {bindingId:string;reservationId:string;fence:string}) {
  if (!uuid(c.bindingId) || !uuid(c.reservationId) || !uuid(c.fence)) return fail();
  return {p_binding:c.bindingId,p_reservation:c.reservationId,p_fence:c.fence};
}

function checkoutClaim(value: unknown): Awaited<ReturnType<Repository['claimForVerifiedSyntheticUser']>> {
  const r = obj(value);
  if (!r) return fail();
  if (r.state === 'denied' || r.state === 'busy' || r.state === 'reconcile') return {state:r.state};
  if (r.state !== 'claimed' || !uuid(r.bindingId) || !uuid(r.reservationId) || !uuid(r.fence) ||
    (r.customerId !== null && !id(r.customerId,'cus_')) ||
    (r.sessionId !== null && (!id(r.sessionId,'cs_test_') || r.customerId === null)) ||
    !ms(r.customerFirstAttemptAt) || !ms(r.checkoutFirstAttemptAt) || !ms(r.leaseUntil)) return fail();
  const c: Claim = {state:'claimed',bindingId:r.bindingId,reservationId:r.reservationId,fence:r.fence,
    customerId:r.customerId,sessionId:r.sessionId,customerFirstAttemptAt:r.customerFirstAttemptAt,
    checkoutFirstAttemptAt:r.checkoutFirstAttemptAt,leaseUntil:r.leaseUntil};
  return c;
}

function eventClaim(value: unknown): Awaited<ReturnType<Repository['claimVerifiedEvent']>> {
  const r = obj(value);
  if (!r) return fail();
  if (r.state === 'duplicate' || r.state === 'busy' || r.state === 'unbound' || r.state === 'denied') return {state:r.state};
  if (r.state !== 'claimed' || !uuid(r.bindingId) || !uuid(r.reservationId) || !uuid(r.fence) ||
    !id(r.customerId,'cus_') || !id(r.sessionId,'cs_test_') ||
    (r.subscriptionId !== null && !id(r.subscriptionId,'sub_')) || !ms(r.leaseUntil)) return fail();
  const c: EventClaim = {state:'claimed',bindingId:r.bindingId,reservationId:r.reservationId,fence:r.fence,
    customerId:r.customerId,sessionId:r.sessionId,subscriptionId:r.subscriptionId,leaseUntil:r.leaseUntil};
  return c;
}

/** Only fixed service-role RPC names and explicitly selected parameters.
 * No route, account grant, raw event, hosted URL or provider secrets. */
export function createSandboxRepository(rpc: SandboxRpc): Repository {
  const call: SandboxRpc = async (name,args) => {
    try { return await rpc(name,args); } catch { return fail(); }
  };
  const bool = async (name:Name,args:Parameters<SandboxRpc>[1]) => {
    const value = await call(name,args);
    if (typeof value !== 'boolean') return fail();
    return value;
  };
  return {
    async claimForVerifiedSyntheticUser(userId) {
      if (!uuid(userId)) return {state:'denied'};
      return checkoutClaim(await call('tfk_sandbox_claim_checkout',{p_user_id:userId}));
    },
    async attachCustomer(claim,customerId) {
      if (!id(customerId,'cus_')) return false;
      return bool('tfk_sandbox_attach_customer',{...fence(claim),p_customer:customerId});
    },
    async attachSession(claim,sessionId) {
      if (!id(sessionId,'cs_test_')) return false;
      return bool('tfk_sandbox_attach_session',{...fence(claim),p_session:sessionId});
    },
    async recordCanonicalState(claim,outcome) {
      if (!id(outcome.sessionId,'cs_test_') || !time(outcome.expiresAt) ||
        !['open','complete','expired'].includes(outcome.status) ||
        (outcome.status==='complete' ? !id(outcome.subscriptionId,'sub_') : outcome.subscriptionId!==null)) return false;
      return bool('tfk_sandbox_record_checkout',{...fence(claim),p_session:outcome.sessionId,
        p_state:outcome.status,p_expires_at:outcome.expiresAt,p_subscription:outcome.subscriptionId});
    },
    async claimVerifiedEvent(event) {
      if (!id(event.eventId,'evt_') || !ms(event.created) || event.created>=4102444800 ||
        !id(event.customerId,'cus_') || !id(event.subscriptionId,'sub_')) return {state:'denied'};
      return eventClaim(await call('tfk_sandbox_claim_event',{p_event:event.eventId,p_created:event.created,
        p_customer:event.customerId,p_subscription:event.subscriptionId}));
    },
    async recordCanonicalSubscription(claim,event,state) {
      if (!id(event.eventId,'evt_') || !ms(event.created) || event.created>=4102444800 ||
        !id(claim.customerId,'cus_') || !id(claim.sessionId,'cs_test_') || !id(event.subscriptionId,'sub_') ||
        state.bindingId!==claim.bindingId || state.reservationId!==claim.reservationId ||
        state.customerId!==claim.customerId || event.customerId!==claim.customerId ||
        state.subscriptionId!==event.subscriptionId ||
        (claim.subscriptionId!==null && claim.subscriptionId!==state.subscriptionId) ||
        !['active','trialing','past_due','canceled','expired','incomplete'].includes(state.status) ||
        !time(state.periodStart) || !time(state.periodEnd) || Date.parse(state.periodEnd)<=Date.parse(state.periodStart) ||
        (state.trialEnd!==null && !time(state.trialEnd)) || (state.status==='trialing' && state.trialEnd===null) ||
        typeof state.cancelAtPeriodEnd!=='boolean') return false;
      return bool('tfk_sandbox_record_subscription',{...fence(claim),p_event:event.eventId,p_created:event.created,
        p_customer:claim.customerId,p_session:claim.sessionId,p_subscription:state.subscriptionId,p_status:state.status,
        p_period_start:state.periodStart,p_period_end:state.periodEnd,p_trial_end:state.trialEnd,
        p_cancel_at_period_end:state.cancelAtPeriodEnd});
    },
  };
}
