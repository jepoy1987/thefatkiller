# Security migration upgrade, rollback and disaster recovery rehearsal

Owner-authorized verification-only draft stacked on PR #53 (a62b8aef3383e231ab5166e1b81f2da8a15bbd16). No existing migration, application, policy, deployment or configuration file changed. No connection to staging/production, real payment provider, customer records, hosted Auth or remote Storage. This is a destructive **synthetic local fixture** rehearsal, not authorization for hosted restore or rollback.

## Rehearsal design and evidence

Native pinned official Supabase PostgreSQL 15.20, Auth v2.200.0-r0 and Storage v1.112.34-r0 migration bundles, preverified locally. Fresh random local password and JWT signing key, password-protected loopback only, no external listeners, separate new ports and marked data directories. The portable wrapper uses verified local bundles and a new scratch directory outside the repository. No hosted CLI operations. All archives, keys, private logs and restored clusters remain in owner-permission scratch and are not committed.

1. Apply 33 historical migrations before the Phase 2A data-integrity boundary. Populate **12 synthetic accounts**, **4 subscription rows** (current Stripe-like, internal premium/coach and historical manual), 120 synthetic nutrition-log rows, related food/saved-meal and journal records, active coaching relationship and existing sharing flags, two dummy Storage metadata rows, and one pending account-deletion record. Capture 17 original fixture-table projections, including original column shapes so legitimate new nullable columns do not look like data loss. System starter foods are excluded from the private-food projection because the catalog migration intentionally inserts catalog rows.
2. Quiesce the native PostgreSQL server. Capture full cluster cold archive plus its separate local encryption key; record SHA-256, relation row-content fingerprints, normalized schema-only dump fingerprint and role/membership fingerprint. Restore only into fresh marked directories and new ports, never over the source. Restore checks compare archive/key SHA-256 before extraction and compare complete selected-schema relation content, schema and role fingerprints after startup.
3. Demonstrate actual Phase 2A preflight failure: insert one deliberately inconsistent synthetic saved-meal food reference. Original migration rejects it with SQLSTATE 23514. Compare the pre-failure and post-failure content/schema/role manifests; they match. Remove only the injected invalid fixture (owner review would be required for any real inconsistency), retry the original migration successfully.
4. Apply all **11** remaining migrations in filename order (44 total), in single-transaction invocations. Populate Stripe sandbox bindings and receipts before the event-identity migration, create in-flight pre-pin claim, populate owner-approved case and MFA fixture before post-lock migration, create pending and completed identities before recovery migration. Verify legacy sharing flags remain true but unconfirmed (coach cannot see nutrition), no automatic administrator grants, disabled internal-grant configuration, legacy receipt identity backfill, old in-flight lease fail-closed then successful retry, original pending lease mapped to one running job and completed receipts not requeued.
5. Inject a deliberately raised error **after actual final recovery migration DDL/backfill**, in the same transaction. Confirm all schema, ACL and relation fingerprints exactly unchanged, then execute the unmodified final migration. Confirm all 17 original fixture projections preserved.
6. Snapshot post-upgrade, restore the **pre-upgrade** archive as a separate rollback clone, verify 94 relation content fingerprints and schema/role match, old security tables absent, original projected content unchanged. Reapply all 11 migrations on the rollback clone without failure injection; repeat populated privacy, scoped MFA support and billing assertions. No destructive down SQL.
7. Restore the **post-upgrade** archive as a separate disaster-recovery clone. Verify 105 relation content fingerprints plus schema/role fingerprints match source exactly, then verify all populated security checks. Existing approved AAL2 support case works in a rolled-back transaction; no case use persists; legacy consent and AAL1/no-claim denial remain intact, existing provider and queue state preserved. Expire only the synthetic pending lease, use the existing recovery claim to recover it, check second attempt completes exactly once and duplicate skips further processing.
8. Confirm official Storage direct-delete protection rejects SQL with 42501. For the metadata-only dummy fixture rows (there are no associated object bytes), use the official transaction-local deletion setting only on the disposable clone and exact two paths, then remove only the known synthetic IDs. No trigger, ACL or policy is disabled. Run the established full security suites on that **recovered** clone after removing fixtures whose presence would violate the strict empty-DB test preconditions; the populated archive remains unchanged and the separate populated recovery checks occurred before cleanup.

### Archive integrity (final portable run)

| Checkpoint | Raw cold archive size | Relation fingerprints | Archive and key SHA-256 | Schema and role fingerprint |
| --- | ---: | ---: | --- | --- |
| Pre-upgrade | 49,930,240 bytes | 94/94 | Match | Match |
| Post-upgrade | 68,055,040 bytes | 105/105 | Match | Match |

Each local restore including hash verification, extraction, start and manifest check took under one second for this tiny dataset. This is **not a hosted recovery-time objective**. Point-in-time equality at the quiesced snapshot is not a production recovery-point guarantee or continuous WAL/PITR validation. Backups contain raw local cluster metadata and local-only keys: never commit, upload, expose or reuse them in hosted systems.

In the initial run, the populated backup/rollback/replay/restore checks passed but post-restore fixture cleanup was stopped by Storage's official direct-delete guard. The final harness explicitly confirms the denial and performs metadata-only fixture cleanup in the guarded local transaction as described above. Subsequent runs passed. No production safeguard was changed.

## Post-restore regression (exact parent source)

| Suite | Result |
| --- | --- |
| Existing pgTAP, all 37 suites | 985/985 |
| Messaging two-session concurrency | 3/3 |
| Genuine Auth session/TOTP integration | 12/12 |
| Original administrator concurrency | 20/20 |
| Post-lock supplemental races | 8/8 |
| Provider event reconciliation | 16/16 |
| Retry/dead-letter/replay/retention | 9/9 |
| Signed synthetic HTTP-to-SQL | 6/6 |
| Signed synthetic webhook-to-recovery-worker | 6/6 |
| Allowlisted administrator denial-log events | 47 verified |
| Existing Stripe mock adapter/HTTP tests (separate offline run) | 56/56 |

Native messaging harness derives the existing test with only Docker exec replaced by loopback psql; all assertions remain unchanged. Genuine Auth service ran against the restored clone, then stopped. After regression, synthetic Auth/users and sandbox identity rows are empty; 68 baseline application/Auth/Storage relation counts unchanged. All rehearsal database processes stopped. No changes to original security/migration/tests; 129 existing Supabase and billing source/test blobs checked against PR #53 tree.

## Reproduce locally

Use the preverified native official bundles (same platform versions above) and a **new private scratch directory outside the repo**. Linux/native PG binaries, Python 3, Perl pg_prove, Node 24, tar and coreutils required. Run with a clean environment; do not load a linked project's env, credentials or existing database:

```sh
env -i HOME="$HOME" PATH="$PATH" \
  TFK_POSTGRES_BUNDLE="/path/to/verified/postgres-native-bundle" \
  TFK_AUTH_BUNDLE="/path/to/verified/auth-native-bundle" \
  TFK_STORAGE_BUNDLE="/path/to/verified/storage-native-bundle" \
  bash supabase/verification/security_migration_rehearsal.sh "/new/private/dr-scratch"
```

The wrapper creates the new cluster, applies official platform service migrations, and invokes the Python harness. It forces loopback, generates local-only secrets, verifies the connected data directory/empty platform baseline and refuses an existing scratch directory. The harness runs untouched application migrations, fingerprints, archives, restores, rollback probes, and the regression checks. The wrapper and Python harness were exercised together from a clean environment. Private output lives under the new scratch directory and nested dr directory, not the repository.

## Operational rollback/DR guidance and limitations

- Owner review the exact intended migration stack, existing schema/data preflight and pending transactions; stop or drain approved writers for a consistent backup boundary. Do not run down migrations or alter old migration history to bypass failures. On preflight error, stop and investigate rather than automatically deleting/rewriting real rows.
- Restore a **separate** environment first; validate counts/content, RLS/privileges, Auth state, receipts, pending queue, data and application smoke tests. A rollback-to-snapshot discards writes after that checkpoint unless a separate approved reconciliation or PITR process recovers them. Never overwrite live customer records or automatically switch an application to the rollback image.
- This is a native **physical cold cluster archive** rehearsal including DB data, role/ACL state, Auth schema, Storage database metadata and the local encryption-key file. Schema-only dump fingerprints aid verification; **logical dump/restore, managed Supabase PITR/WAL, cross-region recovery, actual Storage object bytes, secrets/credential recovery, live provider consistency, hosted migration history, infrastructure/DNS/Vercel restore and customer-data cutover are untested**. Storage API object export/restore must be separately verified; a DB backup is not a Storage object-byte backup.
- Managed Supabase schema/event-trigger/advisor verification not exercised; database contract tests passed in the native environment. No app source changes, full frontend lint/typecheck/build not rerun. Real Stripe, alert delivery, recovery operator runbook and rate/load policies remain separate release gates.

**Local PASS only; hosted rollout NO-GO.** Keep PRs #47–53 and this PR draft and unmerged. No changes to staging or production database, deployment, or existing retention monitoring/Johanna review. No production backup or restore action is authorized by this report.

References: [PostgreSQL file-system backup](https://www.postgresql.org/docs/15/backup-file.html), [PostgreSQL logical dump](https://www.postgresql.org/docs/15/app-pgdump.html), [Supabase backups](https://supabase.com/docs/guides/platform/backups).
