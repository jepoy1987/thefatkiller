# Stripe sandbox adapter — commercial launch work, NOT payment enablement

**Status: disconnected, mock-verified adapter and checkout coordinator only.** No route, database
migration, UI button, account, test price, provider call or payment has been
created by this change. Do not set the enable flag until the following
acceptance gates are implemented and tested. Do not deploy this draft to
production. No final prices, terms or plan packaging are approved here.

## Implemented adapter

- Refuses every environment other than exact TFH Staging on the dedicated
  owner/phase3-stripe-sandbox Vercel preview branch, even if a key is provided.
  Requires an explicit opt-in, a test-mode secret/restricted key, pinned
  version 2024-06-20, exact branch origin, sandbox price and portal configuration.
- Requests only fixed Stripe REST endpoints with server-selected identifiers;
  checks sandbox mode in every response. No request body can select price,
  redirect, role, account or environment. Customer creation sends an opaque
  random binding ID, not names, email addresses, health data or plan roles.
- Idempotency keys use persisted random checkout/customer/portal reservation IDs.
  Checkout and subscription metadata also bind the reservation. The checkout
  coordinator requires a durable atomic claim/fence, a first-attempt clock and
  conservative 23-hour retry ceiling, and re-reads the provider session before
  returning a link. Completed sessions only await reconciliation; expired
  sessions do not immediately start a new checkout. No hosted URL is passed
  to the durable repository. A provider idempotency key alone does not prevent
  two different sessions; the repository contract is not implemented.
- Checkout permits one recurring Premium item and card tests only. A return
  URL is never proof of payment. Portal configuration must deny plan changes
  and pauses and permit cancellation at period end.
- Verifies raw webhook bytes with timestamp tolerance and constant-time
  HMAC comparison. Rejects live, wrong-account/context and wrong-version
  events. Extracts only event/subscription/customer references. The caller
  must enforce the byte limit while streaming BEFORE passing bytes here.
- A fresh canonical subscription is read from Stripe using an independently
  stored binding. Maps statuses to existing TFK subscription statuses and
  requires known price, quantity, period end, and trial end before an active
  grant. Unknown product, collection pause or incomplete trial is ineligible.
  No database writes or entitlement changes are implemented.

## Remaining server/database gates — required, not optional

1. Implement service-only, RLS-protected sandbox billing binding and per-user
   checkout reservation tables/RPCs. Use only separately approved synthetic
   accounts (not users identified by a client-supplied email or UUID). Verify
   server-authenticated identity and account active/not deleting. Preserve
   existing internal grants and reject accounts with an existing nonterminal
   subscription. A dedicated Free synthetic checkout account is needed.
2. Atomically reserve a unique pending checkout per binding; persist and reuse
   the same reservation and provider ID across retries, including crashes
   between provider response and DB commit. Never release merely because
   local time elapsed; retrieve the actual session/subscription and reconcile
   status. Test concurrent clicks and ambiguous provider failures. Do not
   retry a stale Stripe idempotency key beyond its supported lifetime without
   reconciliation. Portal access requires the persisted owner binding.
3. Add service-only durable unique event receipt, per-binding serial lease with
   fencing, and transactional canonical snapshot upsert. Fetch authoritative
   Stripe state only AFTER claiming the lease; prevent stale snapshot commits
   and verify immutable customer, subscription and owner mapping. Do not
   overwrite internal/manual/other provider rows. Deduplicate event IDs
   and handle simultaneous/out-of-order events and terminal-state replays,
   including equal event timestamps. No access grant from event payload,
   browser redirect, client input or unrecognized/missing price.
4. Implement authenticated POST-only same-origin checkout and portal actions,
   stream-limited POST-only webhook, bounded retry, sanitized count-only
   telemetry and reliable reconciliation/alert delivery. Maintain Vercel
   preview protection; webhook ingress needs an explicitly authorized
   secure integration on the sandbox URL, not a public main app bypass.
5. Explicitly configure the sandbox account and one placeholder recurring
   Premium price; validate the tested API contract/SDK versus the configured
   webhook version, card-only test method, test keys, test portal, webhook
   signature and endpoint delivery. No real payment, live secret or price.
6. Verify entitlement lifecycle: successful payment, duplicate checkout,
   payment failure, recovery, cancellation at period end, expiry, replay,
   invalid/expired signature, wrong owner, missing price, provider outage,
   interrupted transaction, deletion conflict. Test both DB and UI, including
   Free blocked from Premium, coach role independent, and no unrelated data.
7. Independently review production activation design; change nothing in
   production until the owner approves a separate release and final terms,
   prices, refund/cancellation policy, tax decisions, support and legal review.

Credentials (names only, exact branch Preview scope): TFK_STRIPE_SANDBOX_ENABLED
(default off), TFK_STRIPE_SANDBOX_SECRET_KEY (test only),
TFK_STRIPE_SANDBOX_WEBHOOK_SECRET, TFK_STRIPE_SANDBOX_PREMIUM_PRICE_ID,
TFK_STRIPE_SANDBOX_PORTAL_CONFIGURATION_ID, TFK_STRIPE_SANDBOX_ORIGIN.
Keep keys in secure Vercel inputs; never paste into chat or code. No new paid
service or production configuration is authorized by this document.

Local verification: 14 adapter tests with entirely mocked fetch and 8 checkout
coordinator tests with a mock atomic repository,
including signature failures, environment guard, customer/price ownership,
checkout/portal URL guard, state mapping and generic failure behavior.
No real provider calls. Durable atomicity, lease expiry, unique SQL constraints,
provider webhook reconciliation and real route authorization are not proven by
the mock repository. Full workspace tests and hosted billing QA remain
unverified. Reference: https://docs.stripe.com/webhooks,
https://docs.stripe.com/api/idempotent_requests,
https://docs.stripe.com/api/subscriptions/object?api-version=2024-06-20.
