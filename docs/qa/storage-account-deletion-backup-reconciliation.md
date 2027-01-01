# Account deletion and backup retention reconciliation hardening

Owner-directed draft stacked on PR #59 (723b93bfae114f512c999ad77c0daf6f43831142). **Local synthetic rehearsal PASS; hosted recovery and retention enforcement NO-GO.** No hosted database, Storage, credentials, deployment, workflow, schema migrations, customer data or real backup access. Only tooling, isolated verification and runbook changes.

## Problem and implementation

A historical clone can contain a formerly valid Auth user even though the current source deleted that account. The current deletion queue references Auth and its row is removed on hard deletion, so replaying only the queue from the historical DB cannot establish that a user is still eligible. Food completion/expiry and changes to Storage generations can also invalidate an older export before its archive's original retention deadline.

- A bounded, read-only repeatable-read query on an independently verified authoritative current database captures a consistent roster of non-soft-deleted, non-queued accounts and current eligible media references joined to existing Storage objects. At most 10,000 active members and 10,000 media entries; a sentinel extra row causes rejection instead of silently truncating evidence. No DB migration, scheduled job, or direct Storage metadata deletion.
- Independently signed Ed25519 current-state checkpoint binds expected source URL digest, unique recovery challenge, source observation time, pseudonymous account commitments, and exact object identity/owner/table/path/creation timestamp/food status and expiry/Storage ID and update timestamp commitments. A separate signer and independently pinned public key from the archive signer are mandatory in the CLI. Checkpoint is accepted for at most five minutes and never from the future. Raw source or clone roster input is protected; hashes are pseudonymous, not anonymous, and the checkpoints must remain confidential.
- Read-only planner verifies both signed receipts, the archive ciphertext inventory, age recovery identity, decrypted manifest and canonical filename/group/deadline, and matches each entry to current positive eligibility. A missing account or media commitment blocks the whole mixed archive. Expired food archive is held without decryption. Any missing/altered/renamed current archive, wrong signer/source/challenge, invalid or stale checkpoint fails closed. Compare **all** clone Auth rows, not just active rows, to the current authoritative roster; a missing positive commitment is a hold, never proof by itself of a completed deletion.
- `ELIGIBLE_FOR_REVIEW` means only archive contents match the fresh checkpoint. It is not permission to restore or activate a database. Planner never modifies the source, destination, archive or roster. Mixed historical archives need supervised reconciliation and approved retirement of every affected copy; do not delete a whole mixed archive automatically (which could remove the only valid backup of other members). Re-export currently eligible material from the independently verified current source when available.

## Executed evidence (2027-01-01 Manila)

Fresh native PostgreSQL 15.20, Auth v2.200.0-r0, Storage v1.112.34-r0, verified age v1.4.0 and OpenSSL Ed25519. 45 immutable migrations; four actual native synthetic Auth signups and nine synthetic JPEGs. Real Storage HTTP and native Auth admin delete; actual service-role worker RPCs, with exporter transport adapter to local role-scoped SQL only.

| Check | Result |
|---|---|
| pgTAP regression | 1,002/1,002; 38 files |
| Existing backup + custody unit suites | 8/8 + 8/8 |
| New current-state reconciliation units | 10/10 |
| Native deletion/reconciliation runner | 18 PASS checkpoints; exit 0 |
| Historical export | Six formerly eligible objects. Both archives eligible before changes. |
| Post-backup deletion/current state | One synthetic account deleted via actual lease, supported Storage delete, preparation and Auth admin API; queue cascaded away. Second account pending deletion. Two foods completed/expired and one progress object replaced. |
| Signed evidence | Missing positive membership held; wrong signer/source/challenge, modified checkpoint, future/stale evidence refused; raw IDs absent. |
| Historical copies | Five stale objects across six original objects detected; both mixed archives held on primary and simulated offsite copy; ciphertext unchanged. |
| New authoritative export | Two current eligible progress objects only; replacement generation included. |
| Independent historic database | 105 exact relation fingerprints, schema and roles; local restore fingerprint check ~0.54s, not a hosted RTO. Actual planner CLI reports two Auth hold accounts. |
| Offline clone | Completed deletion replayed through real worker/Auth; pending account blocked until completion; only newly exported two current progress objects uploaded; seven stale/excluded paths absent, public reads denied. |
| Cleanup | Synthetic checkpoint/signing keys, encrypted copies and decrypted files removed from temporary directory; services stopped. |

Two initial runs failed because SQL-seeded fixture users were not recognized by native Auth, including an attempted instance-ID adjustment. Replaced fixture creation with real native Auth signup and admin read verification; third fresh isolated run passed with no weakened conditions. Local cold database and owner-only source/clone fixtures remain outside Git, with no physical secure-erasure claim. No frontend or billing-concurrency rerun (no application or migration changes).

## Preconditions and release gates

- Capture a **fresh authoritative** current snapshot only under separately authorized, verified source/project identity and write/deletion/restore fence, with an independently communicated fresh random challenge, signer pin and intended source identity. The script cannot itself attest that the SQL input came from the correct database rather than an old clone or a fabricated file, cannot acquire a distributed write fence, and does not prove absence of intervening deletions. The signer must verify provenance, quarantine custody, fresh clock and complete snapshot; re-observe and re-sign immediately before actual recovery/import, and stop if the checkpoint expires or source changes. Fall back to HOLD if source or authoritative independent deletion evidence is unavailable. Do not use a checkpoint from the historical clone as current truth.
- Current-state comparison uses exact reference and Storage generation metadata; it is not a fresh digest of live source bytes or an independently durable deletion tombstone ledger. Actual archive bytes are authenticated by the signed ciphertext hash and internal checksums. Missing positive eligibility can be an operational outage or incomplete evidence, not authorization to erase data.
- This is **not** a complete relational recovery scrub. Even if the clone Auth holds clear, stale application rows, cross-account associations, sessions, signed capabilities, analytics, cached/exported copies, and food metadata may remain. Verify authoritative per-table reconciliation, retained legal records, revocation/drain and all prior gates before activation. Local clone stays offline.
- This planner only flags archives for review; neither early deletion nor mixed-archive rewrite, durable retirement/deletion receipts, encrypted replacement re-export distribution, provider versions/replicas or immutable backup expiry are automated. Obtain separate approved retention action, independently verified safe replacement availability, quarantine and retirement plan before enforcing early deletion across all copies. Escalate hold immediately rather than retaining indefinitely. Genuine independent offsite stores/key vault, encrypted workspace/database archive and hosted RPO/RTO remain untested.

See [operations runbook](../operations/backup-restore-runbook.md). Consult Supabase documentation for hosted backup and Auth behavior before any future authorized recovery: https://supabase.com/docs/guides/platform/backups and https://supabase.com/docs/guides/auth/managing-user-data.

Reproduce with the verified native bundle paths and age/age-keygen from #58, fresh private scratch, no project credentials:

    python scripts/test-storage-backup.py
    python scripts/test-storage-backup-custody.py
    python scripts/test-storage-backup-reconciliation.py
    bash supabase/verification/storage_media_rehearsal.sh /new/private/account-reconciliation --deletion-reconciliation

All PRs #47–59 stay in draft; no merge or deployment authorized.
