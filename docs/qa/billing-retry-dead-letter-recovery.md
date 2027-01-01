# Billing retry, dead-letter and recovery hardening

Owner-authorized draft stacked on PR #52 (c84e87e5544778b9f60abc9207908681551d317d). Synthetic Stripe payment failures and disposable local database only. The existing sandbox remains disconnected from actual checkout, webhook ingress, providers, entitlement grants, production and staging.

## Findings and design

- P1: a pending event identity had no durable attempt budget or dead-letter transition. The private RLS-enabled recovery job stores fixed state, attempt count, one replay allowance, fence, due time, timestamps and a fixed failure category. Migration backfills only unprocessed pinned IDs; a matching existing reconciliation lease is mapped to one running attempt using its original fence. Completed receipts remain unchanged. No raw payloads, error messages, payment data or credentials.
- P1: both signed webhook redelivery and the due-job worker share the same immutable identity, account/billing/binding locks, case-specific lease, and attempts. Every successful claim increments exactly once. Busy/denied/duplicate callbacks do not consume attempts. Five attempts maximum; explicit retryable failures wait 1, 5, 15 and 60 minutes before attempts 2–5. A crashed worker's existing 3-minute lease is the minimum crash retry wait; final expired attempt is marked dead on the next eligible claim/poll. An explicitly failed final attempt moves immediately to dead. No early ack: only the atomic receipt/snapshot/job-completed transaction counts as a successful record.
- P1: current fence, eligible account, exact event and live lease gate failure reports; prior leases cannot release a newer claim or overwrite a committed receipt. The database remains the arbiter of timing, uniqueness and authorization. Existing lock order and post-wait checks remain; non-READ-COMMITTED claims deny. Job state and receipt roll back together on conflict.
- P2: server-only disconnected worker tick selects one due eligible event and performs at most two canonical sandbox GETs with an injected transport; no event-body replay or payment mutation. Generic failure categories, no raw exceptions. It checks the existing exact sandbox flags, rejects malformed claims, validates canonical checkout/subscription identity and lease, and records through the original repository. No default transport, route, scheduled invocation or managed service adapter. The existing HTTP helper is unchanged: if handler failure leaves a claim running, the worker may recover it after lease expiry.
- P1: dead-letter replay is **database-owner only**, not a general administrator privilege or browser/service RPC. Exact event plus binding, current eligibility and fixed reason; one extra attempt total (absolute maximum six), no attempt reset, atomic private audit recording DB execution role, time and reason. A concurrent second replay or any replay of a completed/ineligible event fails. This is intentionally more restrictive than an admin UI; a human operator workflow with MFA and explicit owner case approval requires independent authorization.
- P2: fixed count-only health RPC and typed worker signal indicate attention when dead>0, blocked>0 or due>=10. No outbound alert destination, polling cadence, external notifications or secrets configured. The owner must approve these proposed thresholds and delivery policy before activation.
- P2: explicit owner-only cleanup removes at most 100 completed diagnostic jobs older than 30 days, only when matching receipt exists. It never removes event identity, receipt, replay audit, pending or dead entries; dedupe remains after cleanup. Account/binding deletion cascades through all sandbox state. No scheduled deletion. Proposed 30-day diagnostic policy is a local default, not a legal/production retention decision.

Unknown/unbound and currently ineligible deliveries cannot create new jobs; they remain retryable at the original boundary. Already-pinned ineligible jobs remain blocked and visible in count-only health; no automatic replay or deletion. A dead job requests operator review rather than bypassing the attempt budget on repeated delivery. No handling of real provider retries or notifications is implied. The finite suite does not prove every possible interleaving.

## QA

Verified fresh loopback-only PostgreSQL 15.20 with pinned official Supabase Auth v2.200.0-r0 and Storage v1.112.34-r0 bundles, all prior migrations, this migration and seed. Ephemeral local credentials and synthetic accounts only. Native runtime, not hosted Data API. No real provider API calls, no real payment keys, no external sends.

| Verification | Result |
| --- | --- |
| pgTAP including 25 new recovery security contracts | 985/985 across 37 suites |
| Original administrator concurrency | 20/20 |
| Supplemental post-lock races | 8/8 |
| Messaging concurrency | 3/3 |
| Genuine local Auth/TOTP checks | 12/12 |
| Existing Stripe sandbox adapter/repository/HTTP mock tests | 56/56 |
| Existing provider reconciliation groups | 16/16 |
| Existing signed synthetic HTTP-to-SQL integration | 6/6 |
| Focused retry/recovery scenario groups | 9/9 |
| Signed webhook to disconnected retry-worker integration | 6/6 |
| Exact allowlisted administrator denial events | 47 verified |
| New worker strict scoped TypeScript check | PASS |

Q01 five attempts and backoff, no extra attempt on busy, one audited owner replay and cap six; Q02 expired worker leases exhausted, stale fences refused; Q03 canonical retry success and no late failure overwrite; Q04 concurrent due workers serialize; Q05 failure wins concurrent record; Q06 rollback of failure allows record; Q07 concurrent owner replay and successful canonical recovery; Q08 ineligible pending job blocked with no attempt consumed; Q09 diagnostic retention cap 100, pending/fresh preservation and permanent duplicate receipt after diagnostic cleanup. Time-advancement uses explicit fixture-only SQL on lease/due times; database interval bounds are checked, real contention uses observed independent blocking sessions. Signed worker integration traverses the existing HMAC HTTP boundary, mock Stripe transport, real service-role SQL bridge, worker, canonical record, dead letter, count-only signal and owner replay; membership checksum unchanged. All fixture rows in six sandbox tables and synthetic Auth users removed; 62 baseline relation counts equal after tests. Counts alone are not a content checksum. Services stopped.

## Reproduction

On a freshly bootstrapped, disposable local Supabase database only, with no existing Auth users or sandbox rows and complete migrations + seed:
```sh
export TFK_DISPOSABLE_LOCAL=1 PGHOST=127.0.0.1 PGDATABASE=postgres PGPORT="$LOCAL_TEST_PORT"
# Only protected ephemeral local password, never hosted or port-forwarded.
python3 supabase/verification/sandbox_retry_recovery.py
node supabase/verification/sandbox_retry_worker_local.mjs
python3 supabase/verification/sandbox_provider_event_reconciliation.py
node supabase/verification/sandbox_signed_event_local.mjs
node --test apps/web/tests/stripe-sandbox*.test.js
```
Node 24.24.0 supports the existing TypeScript imports. Existing admin/Auth/messaging harnesses unchanged and run as in #51–52. Worker test injects fake fetch and disables global fetch; hardcoded inert environment strings match the existing sandbox guard but are not contacted. No route registration. Scope-specific TypeScript check used existing compiler, strict ES2022/bundler/DOM+Node types, no dependency updates. Full app lint/typecheck/build not rerun. Managed/local registered-stack advisors unavailable in the native runtime; pgTAP effective ACL, RLS and bridge checks pass.

## Release boundary

**Local PASS only.** Keep #47–52 and this PR draft and unmerged. No staging/production database access, credentials, migration application, configuration changes, webhook ingress, payment, schedule, alert destination, or deployment promotion. The worker RPC transport and cadence, alert policy and delivery, operator runbook/MFA authorization, populated-store upgrade rehearsal, account-level rate/load limits, retention approvals, managed schema/Data API and actual Stripe sandbox end-to-end flow remain release gates. The current provider canonical readback and internal grant safeguards remain intact; this is not production payment enablement. Johanna feedback and retention monitoring are independent.

References: [Stripe webhook delivery and retry](https://docs.stripe.com/webhooks), [PostgreSQL READ COMMITTED](https://www.postgresql.org/docs/15/transaction-iso.html), [Supabase Data API privileges](https://supabase.com/docs/guides/api/securing-your-api).
