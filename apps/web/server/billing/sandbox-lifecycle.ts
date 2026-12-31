import type { CheckoutSnapshot, createStripeSandbox } from './stripe-sandbox';

type Provider = NonNullable<ReturnType<typeof createStripeSandbox>>;
type Claim = {
  state: 'claimed';
  bindingId: string;
  reservationId: string;
  fence: string;
  customerId: string | null;
  sessionId: string | null;
  // Durable FIRST attempted create timestamps, never reset by retry.
  customerFirstAttemptAt: number;
  checkoutFirstAttemptAt: number;
  leaseUntil: number;
};
type ClaimResult = Claim | { state: 'denied' | 'busy' | 'reconcile' };
type Result =
  | { state: 'open'; url: string }
  | { state: 'denied' | 'busy' | 'reconcile' | 'retry_later' | 'awaiting_reconciliation' | 'expired' };

type Outcome = Omit<CheckoutSnapshot, 'url'>;

/**
 * Not an implementation of durable storage. A future service-role-only
 * repository must implement atomic per-customer claims, ownership, fencing,
 * entitlement/deletion rechecks and unique provider identifiers.
 * No checkout route, actual entitlement writer or repository is wired.
 */
export interface SandboxCheckoutRepository {
  claimForVerifiedSyntheticUser(userId: string): Promise<ClaimResult>;
  attachCustomer(claim: Claim, customerId: string): Promise<boolean>;
  attachSession(claim: Claim, sessionId: string): Promise<boolean>;
  // Atomic recheck of eligibility and current fence, persist no hosted URL.
  recordCanonicalState(claim: Claim, result: Outcome): Promise<boolean>;
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_RETRY_MS = 23 * 60 * 60 * 1000;
const PROVIDER_TIME_MARGIN_MS = 60_000;
const validDate = (n: number) => Number.isSafeInteger(n) && n > 0;
const canCreate = (first: number, now: number) =>
  validDate(first) && validDate(now) && first <= now && now - first < MAX_RETRY_MS - PROVIDER_TIME_MARGIN_MS;

/**
 * Only callable by a future authenticated server action, never directly by
 * browser input. The repository owns authorization; the caller supplies only
 * the authenticated user id (never a price, customer, reservation or session).
 * A missing provider response or failed attach must leave the durable claim
 * intact: replay the same idempotency key within its conservative window,
 * otherwise hold for reconciliation. A completed session grants no access.
 */
export async function prepareSandboxCheckout(
  userId: string,
  repository: SandboxCheckoutRepository,
  provider: Provider | null,
  clock = Date.now,
): Promise<Result> {
  if (!provider || !UUID.test(userId)) return { state: 'denied' };
  try {
    const claim = await repository.claimForVerifiedSyntheticUser(userId);
    if (claim.state !== 'claimed') return { state: claim.state };
    const leaseValid = () => validDate(claim.leaseUntil) && validDate(clock()) &&
      claim.leaseUntil - clock() > PROVIDER_TIME_MARGIN_MS;
    if (!UUID.test(claim.bindingId) || !UUID.test(claim.reservationId) ||
        !UUID.test(claim.fence) || !leaseValid() || (claim.sessionId && !claim.customerId)) return { state: 'reconcile' };
    let customerId = claim.customerId;
    if (!customerId) {
      if (!canCreate(claim.customerFirstAttemptAt, clock())) return { state: 'reconcile' };
      customerId = await provider.createCustomer(claim.bindingId);
      if (!await repository.attachCustomer(claim, customerId)) return { state: 'retry_later' };
    }
    const binding = { bindingId: claim.bindingId, customerId };
    let sessionId = claim.sessionId;
    if (!sessionId) {
      if (!leaseValid() || !canCreate(claim.checkoutFirstAttemptAt, clock())) return { state: 'reconcile' };
      const created = await provider.createCheckout(binding, claim.reservationId);
      sessionId = created.sessionId;
      if (!await repository.attachSession(claim, sessionId)) return { state: 'retry_later' };
    }
    if (!leaseValid()) return { state: 'retry_later' };
    // A previous create response can be stale (including an idempotent replay).
    // Always re-read the current provider object before returning its URL.
    const canonical = await provider.fetchCheckout(binding, claim.reservationId, sessionId);
    if (canonical.sessionId !== sessionId) return { state: 'reconcile' };
    if (canonical.status === 'open' && !(Date.parse(canonical.expiresAt) > clock())) return { state: 'reconcile' };
    const state = {
      sessionId: canonical.sessionId,
      expiresAt: canonical.expiresAt,
      status: canonical.status,
      subscriptionId: canonical.subscriptionId,
    };
    if (!await repository.recordCanonicalState(claim, state)) return { state: 'retry_later' };
    if (canonical.status === 'complete') return { state: 'awaiting_reconciliation' };
    if (canonical.status === 'expired') return { state: 'expired' };
    if (!(Date.parse(canonical.expiresAt) > clock())) return { state: 'retry_later' };
    return { state: 'open', url: canonical.url };
  } catch {
    // No provider response, link, account identifier or exception payload leaks.
    return { state: 'retry_later' };
  }
}
