import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Disconnected sandbox adapter. This file does not grant entitlements or
 * expose a route. A durable, service-only reservation/reconciliation layer
 * must bind all identifiers to a verified synthetic account before use.
 */
const STAGING_URL = 'https://nxppfepdgvevlmthzacc.supabase.co';
const STRIPE_API = 'https://api.stripe.com/v1';
export const STRIPE_SANDBOX_API_VERSION = '2024-06-20';
export const MAX_STRIPE_WEBHOOK_BYTES = 256 * 1024;
const BRANCH = 'owner/phase3-stripe-sandbox';
type Env = Record<string, string | undefined>;
type Obj = Record<string, unknown>;
type Fetcher = typeof fetch;
export type SandboxBinding = { bindingId: string; customerId: string };
export type SubscriptionSnapshot = {
  bindingId: string;
  customerId: string;
  subscriptionId: string;
  reservationId: string;
  status: 'active' | 'trialing' | 'past_due' | 'canceled' | 'expired' | 'incomplete';
  periodStart: string;
  periodEnd: string;
  trialEnd: string | null;
  cancelAtPeriodEnd: boolean;
};
export type CheckoutSnapshot = {
  sessionId: string;
  expiresAt: string;
} & (
  { status: 'open'; url: string; subscriptionId: null } |
  { status: 'complete'; subscriptionId: string } |
  { status: 'expired'; subscriptionId: null }
);
export type StripeSandboxEvent = {
  eventId: string;
  created: number;
  subscriptionId: string;
  customerId: string;
};
const object = (value: unknown): Obj | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Obj : null;
const str = (value: unknown): string => typeof value === 'string' ? value : '';
const uuid = (value: unknown) => /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(str(value));
const id = (value: unknown, prefix: string) => new RegExp('^' + prefix + '[A-Za-z0-9]{1,180}$').test(str(value));
const unix = (value: unknown): number | null =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value < 4102444800 ? value : null;
const iso = (value: number) => new Date(value * 1000).toISOString();
const fail = (): never => { throw new Error('Sandbox billing request could not be verified.'); };

export function stripeSandboxConfigured(env: Env = process.env): boolean {
  return config(env) !== null;
}

function config(env: Env) {
  if (env.VERCEL_ENV !== 'preview' || env.VERCEL_GIT_COMMIT_REF !== BRANCH ||
      env.NEXT_PUBLIC_SUPABASE_URL !== STAGING_URL ||
      (env.SUPABASE_URL !== undefined && env.SUPABASE_URL !== STAGING_URL) ||
      env.TFK_STRIPE_SANDBOX_ENABLED !== 'true') return null;
  const key = env.TFK_STRIPE_SANDBOX_SECRET_KEY;
  const webhookSecret = env.TFK_STRIPE_SANDBOX_WEBHOOK_SECRET;
  const price = env.TFK_STRIPE_SANDBOX_PREMIUM_PRICE_ID;
  const portal = env.TFK_STRIPE_SANDBOX_PORTAL_CONFIGURATION_ID;
  const origin = env.TFK_STRIPE_SANDBOX_ORIGIN;
  if (!key || !/^(sk|rk)_test_[A-Za-z0-9]{12,250}$/.test(key) ||
      !webhookSecret || !/^whsec_[A-Za-z0-9]{16,250}$/.test(webhookSecret) ||
      !price || !id(price, 'price_') || !portal || !id(portal, 'bpc_') ||
      !origin || !env.VERCEL_BRANCH_URL || origin !== 'https://' + env.VERCEL_BRANCH_URL) return null;
  try {
    const u = new URL(origin);
    if (u.origin !== origin || !/^thefatkiller-web-git-[a-z0-9-]+-projects-tam\.vercel\.app$/.test(u.hostname)) return null;
  } catch { return null; }
  return { key, webhookSecret, price, portal, origin };
}

function healthyBinding(binding: SandboxBinding) {
  if (!uuid(binding.bindingId) || !id(binding.customerId, 'cus_')) fail();
}

function hostedUrl(value: unknown, hostname: string, prefix: string): string {
  try {
    const u = new URL(str(value));
    if (u.protocol === 'https:' && u.hostname === hostname && !u.port && !u.username && !u.password && (u.pathname === prefix.replace(/\/$/, '') || u.pathname.startsWith(prefix))) return u.href;
  } catch { /* generic failure */ }
  return fail();
}

function signedEvent(body: Uint8Array, signature: string, secret: string, now: number): Obj {
  if (body.byteLength === 0 || body.byteLength > MAX_STRIPE_WEBHOOK_BYTES ||
      signature.length > 2048 || !Number.isFinite(now)) return fail();
  const parts = signature.split(',').map(v => v.trim());
  const timestamps = parts.filter(v => v.startsWith('t=')).map(v => v.slice(2));
  const signatures = parts.filter(v => v.startsWith('v1=')).map(v => v.slice(3));
  if (timestamps.length !== 1 || !/^\d{1,12}$/.test(timestamps[0]!) ||
      signatures.length < 1 || signatures.length > 8) return fail();
  const timestamp = Number(timestamps[0]);
  if (!Number.isSafeInteger(timestamp) || Math.abs(now - timestamp) > 300) return fail();
  const expected = createHmac('sha256', secret).update(timestamps[0]! + '.').update(body).digest();
  // Allow multiple v1 signatures during Stripe signing-secret rotation.
  let matched = false;
  for (const candidate of signatures) {
    if (/^[0-9a-f]{64}$/i.test(candidate)) {
      if (timingSafeEqual(expected, Buffer.from(candidate, 'hex'))) matched = true;
    }
  }
  if (!matched) return fail();
  let event: Obj | null;
  try { event = object(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body))); }
  catch { return fail(); }
  if (!event || event.object !== 'event' || event.livemode !== false ||
      event.api_version !== STRIPE_SANDBOX_API_VERSION || !id(event.id, 'evt_') ||
      !unix(event.created) || event.account != null || event.context != null) return fail();
  return event;
}

function eventReference(event: Obj): StripeSandboxEvent | null {
  const data = object(event.data);
  const payload = object(data?.object);
  let subscriptionId: unknown;
  if (['customer.subscription.created', 'customer.subscription.updated', 'customer.subscription.deleted'].includes(str(event.type))) {
    if (payload?.object !== 'subscription') return fail();
    subscriptionId = payload.id;
  } else if (['checkout.session.completed', 'checkout.session.async_payment_succeeded', 'checkout.session.async_payment_failed'].includes(str(event.type))) {
    if (payload?.object !== 'checkout.session' || payload.mode !== 'subscription') return null;
    subscriptionId = payload.subscription;
  } else if (['invoice.paid', 'invoice.payment_failed'].includes(str(event.type))) {
    if (payload?.object !== 'invoice') return fail();
    if (payload.subscription === null) return null;
    subscriptionId = payload.subscription;
  } else return null;
  if (!payload || payload.livemode !== false || !id(subscriptionId, 'sub_') || !id(payload.customer, 'cus_')) return fail();
  return { eventId: str(event.id), created: unix(event.created)!, subscriptionId: str(subscriptionId), customerId: str(payload.customer) };
}

/**
 * The caller must stream-limit raw request bytes BEFORE this function; never
 * grant access from the event body or a checkout success URL. Verify the
 * current subscription from Stripe with an independently stored binding.
 */
export function readStripeSandboxEvent(env: Env, body: Uint8Array, signature: string, now = Math.floor(Date.now() / 1000)): StripeSandboxEvent | null {
  const cfg = config(env);
  if (!cfg) return fail();
  return eventReference(signedEvent(body, signature, cfg.webhookSecret, now));
}

/** The only supported sandbox product is a single Premium recurring item. */
function snapshot(value: Obj, binding: SandboxBinding, reservationId: string, subscriptionId: string, approvedPrice: string): SubscriptionSnapshot {
  healthyBinding(binding);
  if (!uuid(reservationId)) return fail();
  const metadata = object(value.metadata);
  if (value.object !== 'subscription' || value.livemode !== false || value.id !== subscriptionId ||
      value.customer !== binding.customerId || metadata?.tfk_sandbox_binding !== binding.bindingId ||
      metadata?.tfk_sandbox_reservation !== reservationId ||
      typeof value.cancel_at_period_end !== 'boolean') return fail();
  const start = unix(value.current_period_start);
  const end = unix(value.current_period_end);
  const trial = value.trial_end == null ? null : unix(value.trial_end);
  const cancel = value.cancel_at == null ? null : unix(value.cancel_at);
  if (start === null || end === null || end <= start || (value.trial_end != null && trial === null) ||
      (value.cancel_at != null && (cancel === null || cancel <= start))) return fail();
  const items = object(value.items);
  if (!items || !Array.isArray(items.data) || items.has_more !== false) return fail();
  const item = object(items.data[0]);
  const price = object(item?.price);
  const approved = items.data.length === 1 && item?.quantity === 1 &&
    price?.id === approvedPrice && price.livemode === false && price.type === 'recurring';
  const status = str(value.status);
  const map: Record<string, SubscriptionSnapshot['status']> = {
    active: 'active', trialing: 'trialing', past_due: 'past_due', canceled: 'canceled',
    incomplete: 'incomplete', incomplete_expired: 'expired', unpaid: 'expired', paused: 'expired',
  };
  if (!Object.hasOwn(map, status)) return fail();
  // Known bound subscriptions with an unmapped price or a paused collection
  // are ineligible, not a source of Premium access.
  const normalized = !approved || value.pause_collection != null ||
    (status === 'trialing' && trial === null) ? 'expired' : map[status]!;
  return {
    bindingId: binding.bindingId, customerId: binding.customerId, subscriptionId, reservationId,
    status: normalized, periodStart: iso(start), periodEnd: iso(Math.min(end, cancel ?? end)),
    trialEnd: trial === null ? null : iso(trial), cancelAtPeriodEnd: value.cancel_at_period_end,
  };
}

function checkoutSnapshot(value: Obj, binding: SandboxBinding, reservationId: string, expectedSession?: string): CheckoutSnapshot {
  healthyBinding(binding);
  const metadata = object(value.metadata);
  const expires = unix(value.expires_at);
  if (!uuid(reservationId) || value.object !== 'checkout.session' || value.livemode !== false ||
      !id(value.id, 'cs_test_') || (expectedSession !== undefined && value.id !== expectedSession) ||
      value.mode !== 'subscription' || value.customer !== binding.customerId ||
      value.client_reference_id !== binding.bindingId ||
      metadata?.tfk_sandbox_binding !== binding.bindingId ||
      metadata?.tfk_sandbox_reservation !== reservationId || expires === null) return fail();
  const base = { sessionId: str(value.id), expiresAt: iso(expires) };
  if (value.status === 'open' && value.subscription === null) {
    return { ...base, status: 'open', url: hostedUrl(value.url, 'checkout.stripe.com', '/c/pay/'), subscriptionId: null };
  }
  if (value.status === 'complete' && id(value.subscription, 'sub_')) {
    return { ...base, status: 'complete', subscriptionId: str(value.subscription) };
  }
  if (value.status === 'expired' && value.subscription === null) {
    return { ...base, status: 'expired', subscriptionId: null };
  }
  return fail();
}

export function createStripeSandbox(env: Env = process.env, fetcher: Fetcher = fetch) {
  const cfg = config(env);
  if (!cfg) return null;
  const request = async (path: string, fields?: Record<string, string>, reservation?: string): Promise<Obj> => {
    // Paths are constructed only by fixed methods below using validated IDs.
    const headers: Record<string, string> = {
      Authorization: 'Bearer ' + cfg.key,
      'Stripe-Version': STRIPE_SANDBOX_API_VERSION,
      Accept: 'application/json',
    };
    if (fields) headers['Content-Type'] = 'application/x-www-form-urlencoded';
    if (reservation) headers['Idempotency-Key'] = reservation;
    let response: Response;
    try {
      response = await fetcher(STRIPE_API + path, {
        method: fields ? 'POST' : 'GET', headers, body: fields ? new URLSearchParams(fields) : undefined,
        cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(10000),
      });
    } catch { return fail(); }
    if (!response.ok) return fail();
    try {
      const result = object(await response.json());
      if (!result || result.livemode !== false) return fail();
      return result;
    } catch { return fail(); }
  };
  return {
    async createCustomer(bindingId: string) {
      if (!uuid(bindingId)) return fail();
      const result = await request('/customers', { 'metadata[tfk_sandbox_binding]': bindingId }, 'tfk-sandbox-customer-' + bindingId);
      if (result.object !== 'customer' || !id(result.id, 'cus_') || object(result.metadata)?.tfk_sandbox_binding !== bindingId) return fail();
      return str(result.id);
    },
    async createCheckout(binding: SandboxBinding, reservationId: string) {
      healthyBinding(binding);
      if (!uuid(reservationId)) return fail();
      const customer = await request('/customers/' + binding.customerId);
      if (customer.object !== 'customer' || customer.id !== binding.customerId || customer.deleted === true ||
          object(customer.metadata)?.tfk_sandbox_binding !== binding.bindingId) return fail();
      const price = await request('/prices/' + cfg.price);
      const recurring = object(price.recurring);
      if (price.object !== 'price' || price.id !== cfg.price || price.active !== true ||
          price.type !== 'recurring' || !recurring || !['month','year'].includes(str(recurring.interval)) ||
          typeof price.unit_amount !== 'number' || !Number.isSafeInteger(price.unit_amount) || price.unit_amount <= 0 ||
          recurring.usage_type !== 'licensed') return fail();
      const result = await request('/checkout/sessions', {
        mode: 'subscription', customer: binding.customerId, client_reference_id: binding.bindingId,
        'metadata[tfk_sandbox_binding]': binding.bindingId,
        'subscription_data[metadata][tfk_sandbox_binding]': binding.bindingId,
        'metadata[tfk_sandbox_reservation]': reservationId,
        'subscription_data[metadata][tfk_sandbox_reservation]': reservationId,
        'line_items[0][price]': cfg.price, 'line_items[0][quantity]': '1',
        'payment_method_types[0]': 'card',
        success_url: cfg.origin + '/settings/billing?checkout=returned',
        cancel_url: cfg.origin + '/settings/billing?checkout=canceled',
      }, 'tfk-sandbox-checkout-' + reservationId);
      return checkoutSnapshot(result, binding, reservationId);
    },
    async fetchCheckout(binding: SandboxBinding, reservationId: string, sessionId: string) {
      healthyBinding(binding);
      if (!uuid(reservationId) || !id(sessionId, 'cs_test_')) return fail();
      return checkoutSnapshot(await request('/checkout/sessions/' + sessionId), binding, reservationId, sessionId);
    },
    async createPortal(binding: SandboxBinding, reservationId: string) {
      healthyBinding(binding);
      if (!uuid(reservationId)) return fail();
      const customer = await request('/customers/' + binding.customerId);
      if (customer.object !== 'customer' || customer.id !== binding.customerId || customer.deleted === true ||
          object(customer.metadata)?.tfk_sandbox_binding !== binding.bindingId) return fail();
      const configuration = await request('/billing_portal/configurations/' + cfg.portal);
      const features = object(configuration.features);
      if (configuration.object !== 'billing_portal.configuration' || configuration.id !== cfg.portal || configuration.active !== true ||
          object(features?.subscription_update)?.enabled !== false ||
          object(features?.subscription_cancel)?.enabled !== true ||
          object(features?.subscription_cancel)?.mode !== 'at_period_end' ||
          object(features?.subscription_pause)?.enabled !== false) return fail();
      const result = await request('/billing_portal/sessions', {
        customer: binding.customerId, configuration: cfg.portal, return_url: cfg.origin + '/settings/billing',
      }, 'tfk-sandbox-portal-' + reservationId);
      if (result.object !== 'billing_portal.session' || result.customer !== binding.customerId ||
          result.configuration !== cfg.portal || !id(result.id, 'bps_')) return fail();
      return hostedUrl(result.url, 'billing.stripe.com', '/p/session/');
    },
    async fetchSubscription(binding: SandboxBinding, reservationId: string, subscriptionId: string) {
      healthyBinding(binding);
      if (!uuid(reservationId) || !id(subscriptionId, 'sub_')) return fail();
      return snapshot(await request('/subscriptions/' + subscriptionId), binding, reservationId, subscriptionId, cfg.price);
    },
  };
}
