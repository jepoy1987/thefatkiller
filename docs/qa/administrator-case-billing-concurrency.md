# Administrator case and billing concurrency security review
**2027-01-01 (Manila) | Strict regression draft | NO-GO for release**

Parent draft: PR #49, `7e3b9fba183689329dc1b3aa4349653183d24d73` (stacked on #48 and #47). This is **test and reporting only**: no app code, database migration, policy, RPC, ACL, seed, dependency, CI, production or staging change. All 105 tracked parent Supabase file blobs matched the local source. No hosted credentials, customer data, provider calls, Stripe transactions, deployments or scheduled workers were used.

## Executive finding

Existing case-consumption, rollback and unique-current-subscription boundaries withstand the tested simultaneous requests. However, **seven fail-closed authorization invariants fail under actual lock contention**. In each failing test the request is initially authorized and verifiably waiting on another transaction; revocation, expiration, pending deletion, or disabling internal grants happens **before** the waiting transaction is allowed to proceed. The request nonetheless returns success (SQLSTATE `00000`) with case usage and a committed *success* audit. These are local findings against the draft stack, not evidence of a live vulnerability or customer impact.

**Priority P1 — release blocker.** The attack surface is limited to an already authorized in-flight administrator request and a later change in its authorization state. No anonymous bypass, unscoped membership access or direct forgery of provider rows was demonstrated. Do not deploy the draft security stack with this behavior. The strict runner is intentionally red; no expected-failure classification or test weakening.

## Results (actual two-session schedules)

Every scenario waits for a known holder transaction and observes `pg_blocking_pids` before releasing it. Time-based cases poll database clock/expiry rather than assume a fixed delay. All transactions use READ COMMITTED; the observer runs in an independent connection. Successful cases check committed case-use and audit counts plus target state; failures check that no success state was created. SQLSTATE `42501` is expected for authorization denial and `23505` for the unique-current-row conflict when appropriate.

| ID | Safety invariant | Result |
| --- | --- | --- |
| C01 | Same role-change case concurrent use: one succeeds, second denied | PASS |
| C02 | Rollback first case, retry second: only successful operation consumes case and audit | PASS |
| C03 | Same coach-assignment case concurrent use: one relationship and success audit | PASS |
| C04 | Ten-read support cap: tenth wins, eleventh denied with exact ten audits | PASS |
| C05 | Owner revokes case via row update before queued request acquires lock | PASS |
| C06 | Support case expires while queued behind a pure row lock | **FAIL** — success, uses:audit 1:1 |
| C07 | Owner revokes approved MFA factor while queued on case | **FAIL** — success, uses:audit 1:1 |
| C08 | Member requests account deletion while queued on case | **FAIL** — support response returned, uses:audit 1:1 |
| B01 | Same billing case concurrent use: one current internal plan and audit | PASS |
| B02 | Distinct authorized cases from two admins serialize on same member; one current row, old internal plan historical | PASS |
| B03 | Synthetic trusted provider insert wins current-state conflict; admin denied, case unused | PASS |
| B04 | Admin insert wins; competing synthetic provider insert denied by current-state uniqueness | PASS |
| B05 | Committed provider update from trialing to active wins row-lock race; admin cannot expire provider row | PASS |
| B06 | Approved membership period expires during member billing-lock wait | **FAIL** — active-status internal row inserted with expired period, uses:audit 1:1 |
| B07 | Billing case expires during member billing-lock wait | **FAIL** — internal current row created, uses:audit 1:1 |
| B08 | Owner disables internal grants during member billing-lock wait | **FAIL** — internal current row created, uses:audit 1:1 |
| B09 | Auth session revoked during member billing-lock wait | **FAIL** — internal current row created, uses:audit 1:1 |
| B10 | First billing transaction rolls back, second succeeds; no orphan history or audit | PASS |
| B11 | Concurrent synthetic provider insert rolls back; approved internal grant succeeds | PASS |
| B12 | Member requests deletion during billing wait; mutation guard denies, case/audit transaction rolls back | PASS |

B06 means an invalid period was accepted in a current-status record; it does not establish effective paid entitlement after the period expires. B04 confirms duplicate-row prevention, **not** provider event delivery/retry or reconciliation readiness. B03–B05 and B11 use the actual database `service_role` with synthetic Stripe-labelled rows, not an implemented/provider-authenticated webhook or real payment.

## Root cause and recommended remediation (not implemented)

- P1 — `private.claim_admin_case` checks expiry/actor/target before a potentially blocking `FOR UPDATE`. A revoked row updated by a concurrent transaction is rechecked (C05 passes), but wall-clock expiry and changes to other tables are not equivalent to a row update. The public MFA wrappers check before entering the private implementations. After the case lock is acquired, C06–C08 show the effect of not repeating those checks.
- P1 — `private.admin_assign_internal_plan` checks enablement, case and membership expiry before the per-member advisory lock and subscription row locks. B06–B09 show the missing revalidation after waiting. Existing provider-state checks, unique-current index and account-deletion mutation guard prevented other tested failures.
- Define the linearization point explicitly: a request **still waiting** for the case/target operation lock when authorization becomes invalid must fail without consuming the case or changing state. Once the operation has acquired the full authorization and mutation lock set, concurrent revocation must serialize with it; new requests must deny. This is the conservative proposed safety contract for owner review. The test does not assume cancellation of all already-completed operations.
- In a **separately approved implementation**: lock the relevant case/member resources in a documented consistent order; revalidate scope/expiry using actual wall clock, current MFA role/factor/session/AMR, account status, billing feature flag, membership_end and provider state after all potentially blocking pre-write locks, before consumption/audit and effect. Reconsider stable-function statement snapshots and freshness semantics, and serialize revocation/disable/deletion by bounded lock strategy where required. Keep one-use/cap, atomic audit, provider guard and public RPC contract intact. Add post-lock time/race tests, deadlock/timeout and failed-event logging checks. Re-run all 20 strict assertions on clean database until 20/20, plus original suite. Do not restore blanket admin or unrestricted billing privileges.
- P2 — determine the retry/reconciliation strategy for provider-side events competing with an internal grant; use an authorized mock transport only until an explicitly approved provider flow exists. Ensure provider-owned state is never silently overwritten. The test checks database-level invariants, not external event delivery or billing correctness.

Reference: [PostgreSQL 15 READ COMMITTED behavior](https://www.postgresql.org/docs/15/transaction-iso.html) and [explicit locking](https://www.postgresql.org/docs/15/explicit-locking.html).

## Reproducible local procedure

Use a new disposable Supabase database populated only with platform/Auth/Storage schema, all parent migrations and seed. This runner refuses an existing Auth user, case, billing row, success audit, or enabled internal-grant switch. Do **not** use a staging/production connection, proxy or real credentials. The guard requires explicit disposable marker and loopback DB, non-privileged port, database name postgres. The native runner uses fresh local-only generated password and a new data directory; service listeners bound to loopback only.

From repository root with local `psql` on PATH and environment already set by the disposable local bootstrap (no hosted secrets):
```sh
TFK_DISPOSABLE_LOCAL=1 PGHOST=127.0.0.1 PGDATABASE=postgres PGPORT="$LOCAL_TEST_PORT" \
  python3 supabase/verification/admin_case_billing_concurrency.py
```
Supply only the ephemeral local password via protected local environment. The runner inserts synthetic Auth users, approved MFA factors, sessions, AMR rows, exact case grants and synthetic subscriptions; enables grants only inside each relevant isolated scenario; cleans exact fixture IDs and resets the config disabled. Logs are bounded labels and SQLSTATE, not SQL, credentials, tokens or user data. It exits 1 for safety failures/harness errors and 0 only for fully passing scenarios. Never run it against a hosted database even if forwarded to loopback.

## QA evidence

- Supabase PostgreSQL 15.20 native official pinned artifact; Auth v2.200.0-r0 and Storage v1.112.34-r0 migration bundles previously integrity-verified; 41 application migrations and seed applied. Native loopback TCP used because managed Docker/Unix-socket CLI runtime unavailable. Dedicated fresh database per run; no external services/providers.
- Baseline **936/936 pgTAP (34 suites)** passed. **3/3 existing messaging concurrency** scenarios and **12/12 genuine local Auth/TOTP checks** passed. Baseline 24 bounded denial events validated; after the new races 32 bounded events validated with the existing exact-field checker. The seven unexpected successes are not denial events; each instead had a success ledger record.
- Initial 17-scenario run: **10/17**, seven failures, zero harness errors. Final 20-scenario suite reproduced twice on fresh databases: **13/20** each, same seven failures, zero harness errors and identical normalized output. Strict exit 1 is intentional and required. Real provider hooks and external payments, hosted Data API, managed Auth schema/trigger proof, browser E2E and exact branch web build not exercised in this test-only PR. Web tests/lint/typecheck not rerun because the PR has no app or shared-package edits.
- All 62 baseline application/auth/storage relation row counts restored; additional Auth sessions, factors, AMR, approved factors, case/audit, subscriptions, deletion queue, relationships and preferences counts checked within the new harness. Internal grants disabled at finish. Local DB and Auth service stopped. Counts are not a content checksum.

**NO-GO:** keep #47, #48, #49 and this separate regression PR in draft, retain existing staging candidate and ongoing retention monitoring, no merge or deployment. Recommended next step: owner approval for post-lock authorization revalidation remediation in a separate stacked draft, then run the strict suite again until all 20 invariants hold.
