# Integrated privacy, product safety and security regression contract

Owner-directed draft stacked on PR #79 (ffc867595d67ff309a6e83e97616fe8f5bf37c5d). This is a **test-only** reconciliation, not permission changes, deployment approval, or a product release. No migrations, application logic, grants, lockfiles, CI settings or hosted environments are modified.

## Two mandatory local database stages

The original 28 non-passing legacy suites exercised broad member/admin APIs deliberately revoked by the tracking-only lockdown. Their full original SQL bodies remain unchanged in the pre-lockdown branch of each test. The current release branch tests each mapped quarantined table/RPC (including effective inherited, public and column grants, all overloads for mapped names, actual direct SQL read/delete attempts and representative calls as a synthetic eligible member and admin), with positive supported check-in, actor-scoped export and account deletion. The 16 compatible existing suites remain unchanged. Six of those cover the new privacy/product-safety contract. The additional exact contract checks every permitted signature, no unexpected authenticated or anonymous RPC, table/column ACLs, role bypass, private media buckets and Storage/multipart policies. It exercises own/other/orphan metadata access, signing, upload and deletion denial; this is SQL-policy coverage, not a full HTTP gateway test.

Do **not** change permissions to satisfy obsolete positive expectations. Do **not** report the original 1,002 legacy assertions as having passed on the final schema. Both stages must succeed:
- Baseline: isolated database migrated through PR #61 (45 application migrations, before the six new safety/privacy migrations). The same test files select their original bodies. All 38 historical suites and original 20 admin-case/billing, eight post-lock, 16 sandbox event and nine retry scenario groups are mandatory.
- Current head: separate isolated database migrated through PR #79 (51 application migrations). All 45 SQL suites, five approved-MFA legacy entrypoint denials, 16 sandbox event, nine retry and nine current privacy concurrency scenario groups are mandatory. Disabled legacy admin calls fail before their lock paths; their historical 28 concurrency groups remain covered on the baseline, not reported as current-head lock races.

Example (each stage uses its own verified local runtime, loopback port and ephemeral password provided to psql through the environment; no credentials in commands/logs):
```sh
# On an EMPTY, disposable pre-lockdown DB with cron.launch_active_jobs=off:
TFK_DISPOSABLE_LOCAL=1 PGHOST=127.0.0.1 PGDATABASE=postgres PGUSER=postgres PGPORT=<baseline-port> \
  python supabase/verification/run_integrated_release_regression.py baseline
# On a SEPARATE EMPTY, disposable full-head DB with cron.launch_active_jobs=off:
TFK_DISPOSABLE_LOCAL=1 PGHOST=127.0.0.1 PGDATABASE=postgres PGUSER=postgres PGPORT=<head-port> \
  python supabase/verification/run_integrated_release_regression.py head
```
The runner validates stage markers, the suite count, loopback-only configuration, zero Auth users, inactive cron, runs the appropriate test inventory and fails on a nonzero test result or fixture count change. Run with a scrubbed environment and isolated network. The historical branch is not a fallback on full-head migrations. The exact-head SQL contract is required only on current head. Never run these tests, fixtures or helpers against Staging or Production.

## Evidence from the 2 January 2027 rehearsal (Manila)

| Check | Result |
|---|---|
| Historical regression | 38/38 suites, 1,002/1,002 assertions |
| Historical concurrency | 53/53 scenario groups (20 admin + 8 post-lock + 16 sandbox + 9 retry) |
| Current-head regression | 45/45 suites, 1,902/1,902 assertions |
| Current-head approved-MFA quarantined entrypoint denial | 5/5 |
| Current-head billing event / retry recovery | 25/25 groups |
| Current-head privacy concurrency | 9/9 groups (duplicate resolution, shared JSON quota, media quota, grant revocation, withdrawal, deletion, source replacement, duplicate owner issuance, MFA revocation) |
| Offline backup/custody/reconciliation/evidence unit tests | 36/36 tests |
| Synthetic fixture count reconciliation | identical on both local clones |
| Web evidence at exact PR #79 (previous rehearsal, no web/config changes in this draft) | 616 tests, typechecks/lint passed; not represented as a fresh full web build |

## Release gates that remain open

- New exact-head production build and independent artifact reproducibility: not run because local disk is insufficient. The sealed PR #73 artifact verification is not proof of a PR #79/80 build.
- Real Storage HTTP byte backup/restore on the full stack: not run. The Docker-backed restore harness could not start because the local Supabase CLI path/container stack is unavailable. Offline helper tests and SQL policy checks are not a substitute.
- New registry advisory audit: intentionally not run (no dependency graph upload).
- Johanna's feedback, retention-monitoring completion, professional/legal review and owner authorization: not rechecked or assumed complete.
- Keep all earlier drafts open and unmerged. No promotion, deployment or staging/production change is authorized by this test pass.

**Decision: database regression contract reconciled; overall release remains NO-GO.**
