# Stripe sandbox adapter — commercial launch work, NOT payment enablement

**Status: disconnected, staging persistence and server repository mock-tested.
No checkout/webhook/portal route, actual provider call, test price,
subscription entitlement grant or live payment is enabled.** The user has
not yet configured a Stripe sandbox account. No plan price or terms are
approved here. Do not release this draft to production.

## Implemented and verified within stated scope

- Exact TFH Staging, dedicated `owner/phase3-stripe-sandbox` Vercel Preview
  branch and explicit test-mode opt-in guard. The integrated QA branch cannot
  activate billing. The provider adapter requires a test key, pinned API
  version 2024-06-20, exact branch origin, test price and portal configuration.
- Fixed provider REST endpoints, server-selected IDs and sandbox responses.
  No request-selected price, role, account or redirect; provider customer
  metadata uses opaque random binding IDs, not health or identity data.
- Mock-tested checkout coordinator uses durable reservation, canonical
  customer/session readback, stable idempotency keys, fencing, first-attempt
  clock and conservative 23-hour retry ceiling. Never releases ambiguous
  sessions just because local time expired; completed checkout awaits
  reconciliation rather than grants access. No stored checkout URL.
- Mock-tested canonical signed-event reconciliation uses bounded raw
  signature verification, persisted binding and checkout, a shared per-binding
  lease/fence, canonical Stripe readback, normalized state, event receipt
  and stale/replay rejection. A browser return is not proof of payment.
- Owner-authorized TFH Staging migrations
  `20270101031230_private_stripe_sandbox_reservations.sql` and
  `20270101042524_service_stripe_sandbox_bridge.sql` add three private,
  RLS-enabled tables, six private functions and six fixed typed public
  service-role-only wrappers. No ordinary role/table access, no seeded
  allowed users, no raw event or hosted checkout URL retention and no
  entitlement grant. The private schema does not need exposing.
- A server-only repository/factory maps the six fixed RPCs to normalized
  parameters and validates returned claims and acknowledgement. No caller
  connects it to a route; browser cannot activate it. Mock network only.
- The disconnected `sandbox-http.ts` boundary prepares proposed checkout and
  webhook POST handlers without registering any Next.js route. Requires both
  exact staging opt-ins, branch URL and fixed path, rejects checkout body/query
  and cross-origin requests, and takes only the verified server Auth callback.
  Webhook body is bounded before buffering (256 KiB, at most 2,048 chunks,
  eight-second deadline, raw bytes, no compression); signature checked before
  repository initialization. Ignored valid events, durable duplicates and
  committed canonical snapshots are the only 2xx outcomes. Nonterminal
  reconciliation errors are retryable and responses uncached/sanitized; an
  authorized checkout URL comes only from the canonical provider response.
  No endpoints, concrete request-session adapter, portal HTTP boundary,
  actual provider call or webhook ingress are installed. The tests use
  synthetic mock requests, clocks, repository and provider responses.

See `supabase/qa/private_stripe_sandbox_reservations.md` and
`supabase/qa/service_stripe_sandbox_bridge.md` for the rollback-only
50-assertion fixture, service bridge grants, actual anon/authenticated
denials and unchanged membership checksum/empty post-rollback tables.
Run `node --test apps/web/tests/stripe-sandbox*.test.js` in the installed
workspace. The combined PR evidence records the exact tested source,
not actual Stripe transactions, full workspace QA or parallel-load testing.

## Remaining launch gates

1. Owner creates/configures the dedicated Stripe sandbox and authorizes
   a separate isolated branch preview and one synthetic Free checkout
   identity. Verify test account/API version, approved test-only product,
   placeholder recurring price, card test method and portal settings
   (no plan changes/pauses; cancellation at period end). Keep billing flags
   off until complete. Do not create live prices, apply a commercial
   entitlement or collect payment data.
2. Independently review and wire the disconnected checkout/webhook HTTP
   helpers to authenticated POST-only routes only on the dedicated sandbox
   branch after approval; implement the portal boundary and route. Bind server
   identity, account active/not deleting, allowlisted test user and prior
   nonterminal subscription checks. Keep Preview protected; use a separately
   approved secure webhook ingress without public main-app bypass. Ensure
   sanitized count-only telemetry and bounded retries.
3. Validate actual service-auth PostgREST bridge and legitimate signed event
   delivery, unique atomic reservation and event receipt, simultaneous
   clicks/events, expired leases, ambiguous creates, interrupted commits,
   stale/out-of-order/replayed events, and safe reconciliation. Verify no
   unrelated data or entitlement writes. No provider payloads in logs.
4. Implement and independently review the separately authorized subscription
   lifecycle/access-grant contract; never overwrite internal/manual/other
   provider entitlement data. Confirm payment failure, recovery, cancellation
   at period end, expiry, wrong owner, bad signatures, missing/unapproved
   price and account-deletion conflict. Verify Free vs Premium and Coach
   isolation and no live charges. Current mock modules and private store
   intentionally do not grant actual access.
5. Exercise real sandbox checkout, failure/cancel/recovery, portal, webhook
   verification, reconciliation, alerts and restore in the isolated preview.
   Do not use production keys or customer records.
6. Owner/professional review final paid package, terms, prices,
   cancellation/refunds/tax/legal/support and launch approval. Prepare a
   separate approved production activation plan; never merge or deploy
   simply because Preview builds succeed.

## Credentials — exact dedicated sandbox branch Preview only

Names only; none should be exposed to the browser or committed:
`TFK_STRIPE_SANDBOX_ENABLED` (off),
`TFK_STRIPE_SANDBOX_DB_ENABLED` (off),
`TFK_STRIPE_SANDBOX_DB_SERVICE_KEY` (dedicated server-side staging credential),
`TFK_STRIPE_SANDBOX_SECRET_KEY` (test only),
`TFK_STRIPE_SANDBOX_WEBHOOK_SECRET`,
`TFK_STRIPE_SANDBOX_PREMIUM_PRICE_ID`,
`TFK_STRIPE_SANDBOX_PORTAL_CONFIGURATION_ID`,
`TFK_STRIPE_SANDBOX_ORIGIN`.
Owner enters secrets securely; no live account, new paid service, webhook
access expansion or production change is authorized by this document.

Provider references: https://docs.stripe.com/webhooks,
https://docs.stripe.com/api/idempotent_requests,
https://docs.stripe.com/api/subscriptions/object?api-version=2024-06-20.
