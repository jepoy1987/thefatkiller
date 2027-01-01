// Disconnected HTTP boundary for future owner-approved sandbox routes.
// No route registration, auth adapter, live provider caller or entitlement writer.
import { MAX_STRIPE_WEBHOOK_BYTES, createStripeSandbox, readStripeSandboxEvent } from './stripe-sandbox.ts';
import { sandboxRepositoryConfigured } from './sandbox-repository.ts';
import { prepareSandboxCheckout, type SandboxCheckoutRepository } from './sandbox-lifecycle.ts';
import { reconcileSandboxWebhook, type SandboxReconciliationRepository } from './sandbox-reconciliation.ts';

type Env = Record<string, string | undefined>;
type Repository = SandboxCheckoutRepository & SandboxReconciliationRepository;
type Dependencies = {
  // Must obtain the verified server-side Auth user; never decode a supplied ID.
  getVerifiedUserId: () => Promise<string | null>;
  // Future server-only factory; initialized only after admission.
  getRepository: () => Repository | null;
  fetcher?: typeof fetch;
  clock?: () => number;
};
type RequestFailure = 400 | 408 | 413 | 415;
const CHECKOUT_PATH = '/api/billing/sandbox/checkout';
const WEBHOOK_PATH = '/api/billing/sandbox/webhook';
const BODY_DEADLINE_MS = 8000;
const MAX_BODY_CHUNKS = 2048;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function reply(status: number, state: string, url?: string): Response {
  // No raw error, event, customer, reservation, lease or account identifier.
  return Response.json(url === undefined ? { state } : { state, url }, {
    status, headers: {
      'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      ...(status === 405 ? { Allow: 'POST' } : {}),
    },
  });
}
function admit(request: Request, env: Env, path: string): Response | null {
  if (!sandboxRepositoryConfigured(env)) return reply(404, 'unavailable');
  try {
    const url = new URL(request.url);
    if (url.origin !== env.TFK_STRIPE_SANDBOX_ORIGIN || url.pathname !== path ||
        url.search || url.hash || url.username || url.password) return reply(404, 'unavailable');
  } catch { return reply(404, 'unavailable'); }
  if (request.method !== 'POST') return reply(405, 'method_not_allowed');
  return null;
}

// Bound bytes before buffering, preserve exact bytes for HMAC, reject declared
// or actual oversize, truncated bodies, decompression and stalled streams.
// Request headers and length are not trusted as the sole bound.
async function boundedBody(request: Request, limit: number): Promise<Uint8Array | RequestFailure> {
  const encoding = request.headers.get('content-encoding');
  if (encoding !== null && encoding.toLowerCase() !== 'identity') return 415;
  const length = request.headers.get('content-length');
  if (length !== null && !/^\d{1,9}$/.test(length)) return 400;
  const declared = length === null ? null : Number(length);
  if (declared !== null && declared > limit) return 413;
  if (request.signal.aborted) return 408;
  if (request.body === null) return declared === null || declared === 0 ? new Uint8Array() : 400;

  let reader: ReadableStreamDefaultReader<Uint8Array>;
  try { reader = request.body.getReader(); } catch { return 400; }
  const data = new Uint8Array(limit);
  let size = 0;
  let chunks = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let completed = false;
  let abort: () => void = () => {};
  const timeout = new Promise<408>(resolve => {
    abort = () => resolve(408);
    request.signal.addEventListener('abort', abort, {once:true});
    timer = setTimeout(abort, BODY_DEADLINE_MS);
    if (request.signal.aborted) abort();
  });
  try {
    while (true) {
      const result = await Promise.race([reader.read(), timeout]);
      if (result === 408 || request.signal.aborted) return 408;
      if (result.done) {
        completed = true;
        if (declared !== null && declared !== size) return 400;
        return data.subarray(0, size);
      }
      if (++chunks > MAX_BODY_CHUNKS) return 413;
      const chunk = result.value;
      if (!(chunk instanceof Uint8Array)) return 400;
      if (chunk.byteLength > limit - size) return 413;
      data.set(chunk, size);
      size += chunk.byteLength;
    }
  } catch {
    return request.signal.aborted ? 408 : 400;
  } finally {
    clearTimeout(timer);
    request.signal.removeEventListener('abort', abort);
    if (!completed) void reader.cancel().catch(() => {});
    try { reader.releaseLock(); } catch { /* no payload or error details */ }
  }
}
function bodyError(code: RequestFailure): Response {
  return reply(code, code === 413 ? 'body_too_large' : code === 408 ? 'request_timeout' :
    code === 415 ? 'unsupported_encoding' : 'invalid_request');
}

/** Proposed POST only. No body, query, selected price or caller user ID.
 * The route must supply a verified Auth callback from the request's server
 * session; repository checks its persisted synthetic allowlist/eligibility. */
export async function sandboxCheckoutHttp(request: Request, env: Env, deps: Dependencies): Promise<Response> {
  const denied = admit(request, env, CHECKOUT_PATH);
  if (denied) return denied;
  // Origin is required even for navigational requests. If supplied,
  // Sec-Fetch-Site must also indicate same-origin.
  const site = request.headers.get('sec-fetch-site');
  if (request.headers.get('origin') !== env.TFK_STRIPE_SANDBOX_ORIGIN ||
      (site !== null && site !== 'same-origin')) return reply(403, 'invalid_origin');
  const bytes = await boundedBody(request, 0);
  if (typeof bytes === 'number') return bodyError(bytes);
  try {
    const user = await deps.getVerifiedUserId();
    if (typeof user !== 'string' || !UUID.test(user)) return reply(401, 'unauthenticated');
    if (request.signal.aborted) return reply(408, 'request_timeout');
    const repo = deps.getRepository();
    const provider = createStripeSandbox(env, deps.fetcher);
    if (!repo || !provider) return reply(503, 'retry_later');
    const result = await prepareSandboxCheckout(user, repo, provider, deps.clock);
    if (result.state === 'open') return reply(200, 'open', result.url);
    if (result.state === 'denied') return reply(403, 'denied');
    if (result.state === 'busy') return reply(409, 'busy');
    if (result.state === 'awaiting_reconciliation' || result.state === 'expired') return reply(409, result.state);
    return reply(503, 'retry_later');
  } catch { return reply(503, 'retry_later'); }
}

/** Proposed webhook POST only. No browser/session identity trusted. Stripe's
 * raw HMAC is checked before initializing a repository. Acknowledgement
 * requires an ignored event, durably processed duplicate or canonical commit. */
export async function sandboxWebhookHttp(request: Request, env: Env, deps: Dependencies): Promise<Response> {
  const denied = admit(request, env, WEBHOOK_PATH);
  if (denied) return denied;
  const type = request.headers.get('content-type');
  if (!type || !/^application\/json(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8"))?$/i.test(type.trim())) return reply(415, 'unsupported_media_type');
  const signature = request.headers.get('stripe-signature');
  if (!signature || signature.length > 2048) return reply(400, 'invalid_signature');
  const bytes = await boundedBody(request, MAX_STRIPE_WEBHOOK_BYTES);
  if (typeof bytes === 'number') return bodyError(bytes);
  const clock = deps.clock ?? Date.now;
  try {
    // Check exact raw bytes before any repository/provider initialization.
    const now = clock();
    if (!Number.isSafeInteger(now) || now <= 0) return reply(400, 'invalid_request');
    let event;
    try { event = readStripeSandboxEvent(env, bytes, signature, Math.floor(now / 1000)); }
    catch { return reply(400, 'invalid_signature'); }
    if (!event) return reply(200, 'ignored');
    if (request.signal.aborted) return reply(408, 'request_timeout');
    const repo = deps.getRepository();
    if (!repo) return reply(503, 'retry_later');
    const result = await reconcileSandboxWebhook(env, bytes, signature, repo, deps.fetcher, clock);
    if (result.state === 'recorded' || result.state === 'duplicate' || result.state === 'ignored')
      return reply(200, result.state);
    if (result.state === 'invalid') return reply(400, 'invalid_signature');
    return reply(503, 'retry_later');
  } catch { return reply(503, 'retry_later'); }
}
