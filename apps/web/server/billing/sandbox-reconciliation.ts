import {
  createStripeSandbox, readStripeSandboxEvent,
  type StripeSandboxEvent, type SubscriptionSnapshot,
} from './stripe-sandbox.ts';

type Claim = {
  state: 'claimed';
  bindingId: string;
  reservationId: string;
  fence: string;
  customerId: string;
  sessionId: string;
  subscriptionId: string | null;
  leaseUntil: number;
};
type ClaimResult = Claim | { state: 'duplicate' | 'busy' | 'unbound' | 'denied' };
type Result = {
  state: 'disabled' | 'invalid' | 'ignored' | 'duplicate' | 'retry_later' | 'recorded';
};

type CanonicalState = Pick<SubscriptionSnapshot,
  'bindingId' | 'reservationId' | 'customerId' | 'subscriptionId' |
  'status' | 'periodStart' | 'periodEnd' | 'trialEnd' | 'cancelAtPeriodEnd'>;

/**
 * Contract only. No concrete durable repository, webhook route, database
 * mutation or entitlement grant is installed by this module.
 *
 * A future service-only implementation must use an independently persisted
 * checkout reservation, never create a binding from event metadata, dedupe
 * by event ID, and share the per-binding claim/fence with checkout operations.
 * "duplicate" means a matching event was durably processed, not merely seen.
 * A failed/expired claim or unknown binding must be retryable/reconcilable.
 */
export interface SandboxReconciliationRepository {
  claimVerifiedEvent(event: StripeSandboxEvent): Promise<ClaimResult>;
  // Atomically verify the same event, known session and current fence;
  // recheck the synthetic allowlist, account/consent/deletion eligibility,
  // and uniqueness of the subscription. Persist canonical state and the
  // event receipt together; never persist hosted URLs or raw webhook payload.
  recordCanonicalSubscription(
    claim: Claim, event: StripeSandboxEvent, canonical: CanonicalState,
  ): Promise<boolean>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SESSION = /^cs_test_[A-Za-z0-9]{1,180}$/;
const validClock = (n: number) => Number.isSafeInteger(n) && n > 0;
const PROVIDER_TIME_MARGIN_MS = 60_000;

/**
 * Raw bytes must be stream-limited by the future HTTP entrypoint before
 * invocation. The sandbox adapter verifies the exact environment, HMAC,
 * timestamp, event type and references. Event data is a notification only,
 * not authorization or subscription status. No payment/entitlement behavior
 * is connected here.
 */
export async function reconcileSandboxWebhook(
  env: Record<string, string | undefined>,
  body: Uint8Array,
  signature: string,
  repository: SandboxReconciliationRepository,
  fetcher: typeof fetch = fetch,
  clock = Date.now,
): Promise<Result> {
  const provider = createStripeSandbox(env, fetcher);
  if (!provider) return { state: 'disabled' };
  let event: StripeSandboxEvent | null;
  try {
    const now = clock();
    if (!validClock(now)) return { state: 'invalid' };
    event = readStripeSandboxEvent(env, body, signature, Math.floor(now / 1000));
  } catch {
    return { state: 'invalid' };
  }
  if (!event) return { state: 'ignored' };
  try {
    const claim = await repository.claimVerifiedEvent(event);
    if (claim.state === 'duplicate') return { state: 'duplicate' };
    if (claim.state !== 'claimed') return { state: 'retry_later' };

    const leaseValid = () => {
      const now = clock();
      return validClock(now) && validClock(claim.leaseUntil) &&
        claim.leaseUntil - now > PROVIDER_TIME_MARGIN_MS;
    };
    if (!UUID.test(claim.bindingId) || !UUID.test(claim.reservationId) ||
        !UUID.test(claim.fence) || !SESSION.test(claim.sessionId) ||
        claim.customerId !== event.customerId ||
        (claim.subscriptionId !== null && claim.subscriptionId !== event.subscriptionId) ||
        !leaseValid()) return { state: 'retry_later' };

    const binding = { bindingId: claim.bindingId, customerId: claim.customerId };
    // Event order is not trusted. A bound checkout may not have completed
    // yet; never attach a subscription from metadata or the event alone.
    const checkout = await provider.fetchCheckout(binding, claim.reservationId, claim.sessionId);
    if (checkout.sessionId !== claim.sessionId || checkout.status !== 'complete' ||
        checkout.subscriptionId !== event.subscriptionId || !leaseValid()) return { state: 'retry_later' };

    // Fetch current canonical state for *every* nonduplicate event, including
    // stale/out-of-order events, rather than applying any event snapshot.
    const canonical = await provider.fetchSubscription(binding, claim.reservationId, event.subscriptionId);
    if (canonical.bindingId !== claim.bindingId || canonical.reservationId !== claim.reservationId ||
        canonical.customerId !== claim.customerId || canonical.subscriptionId !== event.subscriptionId ||
        !leaseValid()) return { state: 'retry_later' };

    // Explicit allowlist of returned fields; no provider payload or URLs.
    const state: CanonicalState = {
      bindingId: canonical.bindingId, reservationId: canonical.reservationId,
      customerId: canonical.customerId, subscriptionId: canonical.subscriptionId,
      status: canonical.status, periodStart: canonical.periodStart,
      periodEnd: canonical.periodEnd, trialEnd: canonical.trialEnd,
      cancelAtPeriodEnd: canonical.cancelAtPeriodEnd,
    };
    if (!await repository.recordCanonicalSubscription(claim, event, state)) return { state: 'retry_later' };
    return { state: 'recorded' };
  } catch {
    // No identifiers, exception text, raw events, secrets or data in result.
    return { state: 'retry_later' };
  }
}
