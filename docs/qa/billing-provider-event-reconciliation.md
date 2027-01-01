# Billing provider event reconciliation and idempotency hardening

Owner-authorized draft stacked on #51 (fc924ca8d8dabce8884712707f656841bbccc93f). Isolated local database and synthetic events only. The existing provider integration is a disconnected Stripe **sandbox** adapter, not a payment service. This PR hardens that existing private store and its fixed service-only contract. It does not enable checkout, webhook ingress, a real Stripe account, entitlement writes, payment processing or any production feature.

## Read-only findings and implementation

- P1: the previous receipt was inserted only after provider readback; the same event ID could be claimed by two different bindings before a receipt existed, and an interrupted claim did not permanently pin the event identity. A new private, RLS-enabled event identity table pins the exact normalized event ID, binding, customer, subscription and created value on the first accepted claim. A global unique key serializes conflicting claims; immutable matching identity is required by the receipt foreign key. A pending pin is **not** acknowledgement. Existing committed receipts are backfilled in the migration; old uncompleted leases must expire before retrying with a pin. No raw payload, credentials, URL or health data stored.
- P1: eligibility checked before lock waits may expire during a wait; a receipt/snapshot commit can also wait on the subscription unique index after the lease check. Require READ COMMITTED fresh snapshots, share the existing per-member billing advisory lock before the account-deletion lock, recheck allowlist/account/plan eligibility after binding/event-key locks, and check wall-clock lease/eligibility after provisional receipt and snapshot writes. Late failure rolls both back. Keep original fence/lease, canonical binding and subscription uniqueness, account/deletion restrictions and service RPC signatures. Existing direct subscription writers are not newly authorized or modified.
- P1: a processed canonical cancellation cannot be replaced by a different status for the same subscription. Other normalized states, including past_due and expired (which can mean unpaid or paused), may recover with a canonical read. If a canceled subscription gets an inconsistent normalized status, the service denies it and requests retry, rather than resurrecting it. Provider timestamps remain identity metadata, not ordering authority; equal-second and older events still fetch current canonical state. The existing HTTP helper acknowledges only ignored events, matching completed duplicates or successful atomic commits.
- P2: preserve least privilege. No client/ordinary-role access to new data or helper and no service-role direct table privileges; existing fixed service-only invoker bridge unchanged. No existing migration, app, shared package, environment configuration, CI or deployment setting altered.

The pending identity remains until account/binding deletion; no automatic pruning or retry worker introduced. This conservatively preserves deduplication during retries. Retention, bounded operational retry and manual replay/dead-letter handling require owner-approved operational policy before any real delivery is enabled. The table stores normalized identifiers, not an event body hash; verified event authenticity and canonical provider readback remain a trusted server responsibility. Actual Stripe event IDs and current object retrieval, not chronological delivery assumptions, are the basis for reconciliation.

## Local verification

Two fresh standalone local databases built with pinned Supabase PostgreSQL 15.20, official Auth v2.200.0-r0 and Storage v1.112.34-r0 bundles, complete prior migration chain and seed. Ephemeral local password and loopback-only TCP; no live provider, Supabase project connection, customer or payment credentials. The signed-event test injects a fake fetcher and disables global fetch, using the existing disconnected HTTP helper and repository with an explicitly local service-role psql RPC adapter. Inert configuration strings match the existing sandbox guards but no browser, external URL, actual provider transport or PostgREST endpoint is contacted.

| Verification | Result |
| --- | --- |
| pgTAP (12 additional catalog/contract assertions) | 960/960 across 36 suites, both runs |
| Original strict administrator concurrency | 20/20, both runs |
| Supplemental post-lock races | 8/8, both runs |
| Messaging races | 3/3, both runs |
| Genuine local Auth/TOTP | 12/12, both runs |
| Existing Stripe adapter/lifecycle/reconciliation/repository/HTTP mock tests | 56/56, unchanged source |
| Provider event scenario groups (strict) | 12/12 first run; 16/16 final run |
| Signed synthetic HTTP-to-local-SQL integration | 6/6 |
| Exact allowlisted admin denial-log records | 47 verified |

Provider-specific scenario groups: S01 identity pin, in-flight duplicate, cross-binding/timestamp mismatch, lease takeover/stale fence, invalid snapshot, atomic record, exact duplicate, distinct same-second/out-of-order notifications, recovery, cancellation, unbound and non-READ-COMMITTED refusal; S02 simultaneous duplicate claim; S03 concurrent cross-binding ID conflict; S04 claim rollback/retry; S05 committed receipt vs duplicate; S06 receipt rollback/retry; S07 subscription unique-index conflict; S08 conflicting provider holder rollback; S09 lease expires during unique-index wait; S10 allowlist expires during binding wait; S11 owner disables during wait; S12 internal paid grant wins billing lock; S13 allowlist expires during unique-index wait; S14 checkout and notification share fence; S15 existing provider billing wins billing lock; S16 eligibility disabled after claim before record. S02–S15 blocking schedules use independent local sessions and observe pg_blocking_pids before release where relevant. No expected failures.

Signed flow: forged signature never enters store; mocked provider failure and occupied lease produce retry without receipt; expired lease takeover commits once and exact duplicate skips fetch; old notification reads canonical cancellation; inconsistent post-cancellation active snapshot denies; no membership writes. The full public subscription-content checksum is unchanged during the signed flow. All four sandbox tables and synthetic Auth users empty after cleanup, and 62 baseline application/Auth/Storage relation counts equal before/after; count equality alone is not a content checksum. Local services stopped. All required existing parent Supabase and billing source/test blobs verified against GitHub parent tree.

## Reproduction and boundaries

Use a new locally bootstrapped disposable Supabase database only, with full migration chain and seed, no existing Auth users or sandbox rows. Never forward a hosted database to loopback; do not load real credentials or live network transport. Run pgTAP and existing administrator/Auth/messaging suites as in #51. From repository root:
```sh
export TFK_DISPOSABLE_LOCAL=1 PGHOST=127.0.0.1 PGDATABASE=postgres PGPORT="$LOCAL_TEST_PORT"
# Ephemeral local password supplied through protected environment only.
python3 supabase/verification/sandbox_provider_event_reconciliation.py
node supabase/verification/sandbox_signed_event_local.mjs
node --test apps/web/tests/stripe-sandbox*.test.js
```
The Node test requires a Node runtime supporting TS type stripping (verified Node 24.24.0) and local psql. These harnesses are strict and fail on unexpected results. No frontend source changes; full frontend build, lint and typecheck not rerun. CLI security advisors could not run on the unregistered native loopback stack (local CLI requires a registered stack); catalog-level effective grants, RLS and FK checks passed. No hosted advisor invoked.

**Local PASS, hosted release NO-GO:** actual provider delivery, managed Supabase/Data API service authorization, populated-store migration upgrade rehearsal, worker/retry reconciliation, direct non-cooperating provider writers, provider-side canonical state consistency, payment/entitlement lifecycle, alerts and actual Stripe sandbox approval remain unverified. The current implementation serializes cooperating billing writers and never writes application membership from webhook events; it is not a general live billing integration or proof of every interleaving. Existing in-flight pre-migration claims are fail-closed until retry. Maintain draft #47–51 and this PR; do not apply to staging/production, enable pricing, register routes, merge or deploy. Johanna review and retention monitoring remain independent.

References: [Stripe webhook delivery, duplicates, event ordering](https://docs.stripe.com/webhooks), [PostgreSQL READ COMMITTED](https://www.postgresql.org/docs/15/transaction-iso.html), [Supabase Data API security](https://supabase.com/docs/guides/api/securing-your-api).
