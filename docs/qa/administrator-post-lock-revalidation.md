# Administrator post-lock authorization revalidation

Owner-approved, isolated local-only security remediation stacked on draft PR #50 (79377838c6402e989f145d90bd7b17ee846ffd61). No hosted database, payment, deployment, environment settings, or existing draft changes. The earlier regression report deliberately remains unchanged as historical evidence.

## Security contract

The seven fail-closed invariants previously reported in PR #50 are now satisfied. An initially authorized administrator request that remains blocked when its case, role, MFA, account or billing authorization becomes invalid must not return protected data, commit mutations, consume a case use or record a success. Requests that have completed the final authorization gate serialize with subsequent changes to the locked authorization rows; this is not cancellation of an already authorized operation.

The migration splits case locking and case consumption. The security-definer helpers use fresh READ COMMITTED snapshots and clock_timestamp(), not transaction-start time. Non-READ-COMMITTED privileged operations fail closed, rather than accept stale snapshots. Lock order for these RPCs is case, billing-member advisory lock (billing only), sorted account-deletion advisory locks, operation rows, then final owner config/plan (billing), administrator role, live Auth session, verified factor, approved factor and TOTP AMR locks. Exact actor, target, action, coach/plan, case usage, scope, expiry, account status, MFA and billing period/feature flag are rechecked before atomic case consumption and success audit. Final authorization rows are held until transaction completion. The original public RPC signatures and sanitized denial boundary remain in place; private helpers are not directly executable by public, anon, authenticated or service_role.

For mutations, provisional writes are performed transactionally after the first fresh check and before the final authorization gate, so implicit index/trigger lock waits are also covered. A final denial rolls back those writes, case usage and success audit together through the existing RPC exception boundary. No provisional data is committed or returned on denial. The provider-state guard and unique-current-subscription invariant remain unchanged. The migration preserves existing member sharing and internal-grant default-disabled policies.

## Local results

| Suite | Result |
| --- | --- |
| Unmodified PR #50 strict concurrency suite | 20/20, twice on fresh databases |
| Previously failing C06–C08, B06–B09 | 7/7 fixed |
| Additional post-lock race suite | 8/8 |
| pgTAP including 12 new contract assertions | 948/948 across 35 suites |
| Existing messaging concurrency | 3/3 |
| Genuine local Auth/TOTP boundary checks | 12/12 |
| Bounded server-log denial records | 47 verified, exact allowlisted fields and required categories |

Original concurrency coverage remains identical, including case-use caps, rollback/retry, provider races, membership and case expiry, MFA revocation, deletion and feature-disable races. No expected-failure exemptions or weakened assertions. All eight supplemental scenarios passed:

- R01 operator role revoked during case wait.
- R02 actual database wall-clock MFA expiry during case wait.
- R03 Auth revocation during provider unique-index wait, including provisional billing rollback.
- R04 owner disables grants during provider unique-index wait, including rollback.
- R05 revocation after successful linearization serializes; next request denied.
- R06 repeatable-read request fails closed.
- R07 lock timeout rolls back usage and audit.
- R08 MFA revocation during target-role row wait.

The runners observe actual blocked sessions using pg_blocking_pids; time-based cases use database wall clock. Both strict suites report zero failed safety invariants and zero harness errors. All 62 baseline application/Auth/Storage relation counts restored, plus exact fixture cleanup assertions; count equality is not a content checksum. Internal grants disabled at exit.

## Reproduce

Bootstrap a disposable local Supabase PostgreSQL database using platform schema, Auth and Storage migrations, the full parent migration chain, this migration and seed, with synthetic fixtures only. Verification used pinned native PostgreSQL 15.20, Auth v2.200.0-r0 and Storage v1.112.34-r0, loopback listeners and a freshly generated local password; local DB and Auth stopped after verification. Each run used a new data directory. Native platform runtime, not hosted or Docker CLI stack. Run pgTAP, the existing messaging and real Auth integration checks, then from repository root:

```sh
TFK_DISPOSABLE_LOCAL=1 PGHOST=127.0.0.1 PGDATABASE=postgres PGPORT="$LOCAL_TEST_PORT" \
  python3 supabase/verification/admin_case_billing_concurrency.py
TFK_DISPOSABLE_LOCAL=1 PGHOST=127.0.0.1 PGDATABASE=postgres PGPORT="$LOCAL_TEST_PORT" \
  python3 supabase/verification/admin_post_lock_revalidation.py
```

Supply the ephemeral local password through the protected environment; never use or forward hosted credentials/connections. Both scripts inherit the original disposable database safety guard and strict exit status. The supplemental runner reuses the original harness with independent synthetic fixtures.

## Remaining release gates

Local PASS only; keep this PR and #47–50 draft. PostgreSQL can abort deadlocked transactions and this design fails closed, but this finite suite does not prove every possible schedule or operational retry behavior. Provider tests use synthetic trusted service-role writes, not real payment webhooks; event retry/reconciliation, managed Supabase schema/trigger compatibility, hosted Auth/MFA and log sink configuration, hosted Data API and end-to-end client verification remain release gates. No managed Supabase advisor pass is claimed; local catalog privilege tests are included. No frontend/shared-package edits, so no new web build/lint/typecheck run as part of local database verification. The current staging candidate, retention monitoring and Johanna's review remain independent and undisturbed. No merge or deployment authorization is implied.

References: [PostgreSQL READ COMMITTED](https://www.postgresql.org/docs/15/transaction-iso.html), [function volatility and snapshots](https://www.postgresql.org/docs/15/xfunc-volatility.html), [clock_timestamp](https://www.postgresql.org/docs/15/functions-datetime.html), [explicit locking](https://www.postgresql.org/docs/15/explicit-locking.html).
