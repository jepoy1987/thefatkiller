// Disconnected server-side worker tick. No route, scheduler, transport,
// provider mutation, entitlement grant or default network fetcher.
import { createStripeSandbox, type StripeSandboxEvent } from './stripe-sandbox.ts';
import { createSandboxRepository, sandboxRepositoryConfigured, type SandboxRpc } from './sandbox-repository.ts';
import type { SandboxReconciliationRepository } from './sandbox-reconciliation.ts';

type Env = Record<string, string | undefined>;
type Name = Parameters<SandboxRpc>[0] | 'tfk_sandbox_claim_due_event' |
  'tfk_sandbox_fail_event' | 'tfk_sandbox_recovery_health';
export type SandboxRecoveryRpc = (name: Name, args: Parameters<SandboxRpc>[1]) => Promise<unknown>;
type Claim = Extract<Awaited<ReturnType<SandboxReconciliationRepository['claimVerifiedEvent']>>, { state: 'claimed' }>;
type Failure = 'provider_unavailable' | 'canonical_mismatch' | 'storage_rejected' | 'worker_error';
type Tick = { state: 'disabled' | 'idle' | 'retry_later' | 'recorded' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const uuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);
const id = (v: unknown, prefix: string): v is string =>
  typeof v === 'string' && new RegExp('^' + prefix + '[A-Za-z0-9]{1,180}$').test(v);
const ms = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0;
const obj = (v: unknown): Record<string, unknown> | null =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null;

function readClaim(value: unknown): { claim: Claim; event: StripeSandboxEvent } | null {
  const r = obj(value);
  if (!r || r.state !== 'claimed' || !uuid(r.bindingId) || !uuid(r.reservationId) ||
      !uuid(r.fence) || !id(r.customerId, 'cus_') || !id(r.sessionId, 'cs_test_') ||
      !id(r.eventId, 'evt_') || !ms(r.eventCreated) || r.eventCreated >= 4102444800 ||
      !id(r.eventSubscriptionId, 'sub_') ||
      (r.subscriptionId !== null && r.subscriptionId !== r.eventSubscriptionId) ||
      !ms(r.leaseUntil)) return null;
  return {
    claim: { state: 'claimed', bindingId: r.bindingId, reservationId: r.reservationId,
      fence: r.fence, customerId: r.customerId, sessionId: r.sessionId,
      subscriptionId: r.subscriptionId, leaseUntil: r.leaseUntil },
    event: { eventId: r.eventId, created: r.eventCreated, customerId: r.customerId,
      subscriptionId: r.eventSubscriptionId },
  };
}

/** One due claim, at most two canonical GETs, one outcome. The persisted
 * identity came from the verified webhook path. No event payload is replayed.
 * All failures are retryable or dead-lettered by the DB; never acknowledge
 * a provider event here. Caller must explicitly supply a transport. */
export async function runSandboxRecoveryOnce(env: Env, rpc: SandboxRecoveryRpc,
  fetcher: typeof fetch, clock = Date.now): Promise<Tick> {
  if (!sandboxRepositoryConfigured(env) || typeof fetcher !== 'function') return { state: 'disabled' };
  const provider = createStripeSandbox(env, fetcher);
  if (!provider) return { state: 'disabled' };
  let parsed: ReturnType<typeof readClaim>;
  try {
    const raw = await rpc('tfk_sandbox_claim_due_event', {});
    if (obj(raw)?.state === 'idle') return { state: 'idle' };
    parsed = readClaim(raw);
  } catch { return { state: 'retry_later' }; }
  if (!parsed) return { state: 'retry_later' }; // unknown claim -> lease recovery
  const { claim, event } = parsed;
  const fail = async (reason: Failure): Promise<Tick> => {
    try {
      await rpc('tfk_sandbox_fail_event', { p_binding: claim.bindingId,
        p_reservation: claim.reservationId, p_fence: claim.fence,
        p_event: event.eventId, p_failure: reason });
    } catch { /* lost response or database outage: lease expiry recovers */ }
    return { state: 'retry_later' };
  };
  const leaseValid = () => {
    const now = clock();
    return ms(now) && claim.leaseUntil - now > 60_000;
  };
  try {
    if (!leaseValid()) return fail('worker_error');
    const binding = { bindingId: claim.bindingId, customerId: claim.customerId };
    const checkout = await provider.fetchCheckout(binding, claim.reservationId, claim.sessionId);
    if (checkout.sessionId !== claim.sessionId || checkout.status !== 'complete' ||
        checkout.subscriptionId !== event.subscriptionId || !leaseValid()) return fail('canonical_mismatch');
    const canonical = await provider.fetchSubscription(binding, claim.reservationId, event.subscriptionId);
    if (canonical.bindingId !== claim.bindingId || canonical.reservationId !== claim.reservationId ||
        canonical.customerId !== claim.customerId || canonical.subscriptionId !== event.subscriptionId ||
        !leaseValid()) return fail('canonical_mismatch');
    try {
      if (!await createSandboxRepository(rpc).recordCanonicalSubscription(claim, event, canonical)) {
        return fail('storage_rejected');
      }
    } catch { return fail('storage_rejected'); }
    return { state: 'recorded' };
  } catch { return fail('provider_unavailable'); }
}

const HEALTH = ['pending', 'retry', 'running', 'dead', 'completed', 'due', 'blocked'] as const;
export type SandboxRecoveryHealth = Record<typeof HEALTH[number], number>;
/** Count-only operational alert signal. No destination is configured. */
export async function readSandboxRecoveryHealth(env: Env, rpc: SandboxRecoveryRpc):
  Promise<{ counts: SandboxRecoveryHealth; needsAttention: boolean } | null> {
  if (!sandboxRepositoryConfigured(env)) return null;
  try {
    const raw = obj(await rpc('tfk_sandbox_recovery_health', {}));
    if (!raw || Object.keys(raw).length !== HEALTH.length ||
      HEALTH.some(k => typeof raw[k] !== 'number' || !Number.isSafeInteger(raw[k]) || raw[k] as number < 0)) return null;
    const counts = Object.fromEntries(HEALTH.map(k => [k, raw[k]])) as SandboxRecoveryHealth;
    return { counts, needsAttention: counts.dead > 0 || counts.blocked > 0 || counts.due >= 10 };
  } catch { return null; }
}
