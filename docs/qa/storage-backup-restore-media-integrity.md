# Storage backup, restore and media integrity rehearsal

Owner-authorized, verification-only draft stacked on PR #54 (08e1a9b4095d536f6ec07e690dc7d0adc2fab3b1). **Byte recovery PASS; security/release gate NO-GO** pending the deletion read-access decision and a real encrypted archive rehearsal. No staging or production connection, no actual member data, no schema/policy/application/operational exporter changes, no deployment or schedule activation.

## Isolation and method

- Native preverified Supabase PostgreSQL 15.20, Auth v2.200.0-r0 migrations, and Storage v1.112.34-r0. The actual Storage HTTP service used file-backed storage, random loopback ports, and ephemeral local-only JWTs/password. HTTP redirects and proxies are disabled in the rehearsal client. Only synthetic 8x8 JPEGs, four example.test Auth identities, and synthetic application metadata.
- Apply all 44 immutable migrations and run all 37 original pgTAP suites on the clean local database. Take a quiesced pre-upload DB snapshot after creating synthetic application references; the archive/key SHA-256, 105 relation content fingerprints, schema fingerprint and role/membership fingerprint are checked by the existing PR #54 restore helpers. Restore into a **different** marked local database, port and empty filesystem Storage backend.
- Upload via the actual Storage API; read using service-role/member/anon JWTs. The existing scripts/storage-backup.py exporter candidate/current contract is exercised using an explicit test adapter: service-role SQL executes the actual RPCs and the native Storage service handles actual HTTP downloads. No production transport logic is replaced or edited; no local PostgREST/Kong gateway in this runtime. Use its actual _copy_one, verify_directory, and _safe_extract for the synthetic archive. Only raw tar, not the age encryption wrapper, was exercised because age/age-keygen were not installed.
- Before restoring bytes, reconcile deletion requests made after the database snapshot. Verify the extracted manifest, original source reference IDs, destination candidate eligibility and canonical paths. Upload only eligible files into the empty destination through the Storage API, not by inserting into storage.objects. Re-read bytes and test owner/cross-owner/public access. This is a rehearsal procedure, not a production restore command: destination eligibility revalidation alone is not a transactional restore fence.
- All actual JPEG data, private logs, tar files and ephemeral keys stay in private scratch outside the repo; no fixture files or secrets committed. Both local Storage services and both database processes were stopped. 116 existing migration, test, verification and script blobs matched PR #54's tree.

## Results (final clean native run)

| Check | Result |
| --- | --- |
| Existing pgTAP regression | 985/985 across 37 suites |
| Existing storage backup Python unit suite | 8/8 (checksums, missing/unexpected objects, owner path, expiry, prune dry-run, sanitized alert shape) |
| Real Storage uploads | 9 initial synthetic JPEGs, plus one fault-injection object |
| Source private access | Four eligible owner reads byte exact; 12 cross-owner/anon/public attempts denied |
| Retention / account deletion inventory | Completed and expired food, pending deletion, orphan exclusions; keyset paging size 2 |
| Expired food owner read | Denied |
| Pending deletion owner read | **FAIL: prior valid member JWT still receives HTTP 200 for own progress photo** |
| Replacement between inventory and copy | Rejected by actual candidate-current RPC |
| Account deletion between inventory and copy | Rejected by actual candidate-current RPC |
| Missing metadata | Export rejects dangling application reference |
| Missing bytes despite existing metadata | Export rejects physical file loss; fault fixture removed via actual Storage DELETE (metadata checked absent) |
| Manifest SHA-256 and size | 4/4 eligible byte copies verified |
| Same-size corruption / missing archive member | Both refused |
| Tar extraction and clean revalidation | Pass |
| Independent DB cold restore | 105/105 relation content; schema/role and raw archive/key hashes match; 70,686,720-byte synthetic cold archive |
| Independent Storage restore | 4/4 exact JPEG bytes, 4/4 correct source reference IDs, intended owners read, cross-member/public denied; 5/5 excluded objects absent; exactly four destination storage.objects rows |

The restore gate deliberately exits 2 on any reproduced deletion-read blocker, even when byte recovery passes; passing the byte-copy checks must not be mistaken for a green security gate. First run stopped at the failing deletion read; later runs retain the negative test while completing the remaining independent checks. No policy was weakened to obtain results.

## Finding and recommended follow-up

**High-priority privacy hardening — pending-deletion access is not immediately revoked for progress media.** On the native stack, a member token used successfully before the actual request_account_deletion RPC still reads that member's progress-photo bytes after the deletion was queued. The historical deletion migration explicitly revokes refresh sessions and guards mutations (restrictive Storage INSERT/UPDATE policies); the older progress-photo SELECT policy checks the owner folder. It does not check deletion status. This is an existing design boundary, not evidence of cross-member exposure or a hosted incident. Under a stricter privacy expectation, further reads should fail immediately even during the deletion grace period. Keep draft; obtain owner review for additive restricted SELECT policy (including food media), suitable non-locking live account predicate, signed URL behavior, and genuine Auth/session + real API regression. Do not alter the scheduled deletion worker or unrelated accounts. The exporter already denies queued-deletion candidates and post-download stale candidates in this test.

**Remaining DR release gates:** run the original export_backup/verify_archive end-to-end with a verified age binary/key pair and separated food/progress archives on encrypted temporary storage, including expiry/prune and wrong-key/archive tamper checks; test actual object storage backend, gateway and signed URLs; establish independent offsite backup destination/access controls, retention/deletion reconciliation (including already-existing backups, food TTL and post-snapshot account deletion), restore-time authorization and a documented restore runbook. Verify hosted RPO/RTO separately when explicitly approved. No live storage, S3, presigned URL, KMS, cloud backups, PITR or real deletion worker was exercised. No claims about hosted behavior or recovery timing. Existing Docker/CLI-dependent test-backup-restore.py could not run because node_modules/.bin/supabase was unavailable; its native DB/byte recovery counterpart here was exercised. Frontend lint/typecheck/build not run (no frontend changes); prior stack concurrency/worker suites not rerun in this media-only rehearsal.

## Reproduce locally

Use only preverified native platform/service bundles and a fresh private scratch directory, never a linked project or imported real data. Requires Python 3 + Pillow, Perl pg_prove, shell/coreutils/tar, native PostgreSQL and the pinned Auth/Storage bundles. Run from repo root:

```sh
env -i HOME="$HOME" PATH="$PATH" \
  TFK_POSTGRES_BUNDLE="/path/to/verified/postgres-native-bundle" \
  TFK_AUTH_BUNDLE="/path/to/verified/auth-native-bundle" \
  TFK_STORAGE_BUNDLE="/path/to/verified/storage-native-bundle" \
  bash supabase/verification/storage_media_rehearsal.sh "/new/private/media-scratch"
python scripts/test-storage-backup.py
```

Read the local report; exit 2 is the observed negative security gate. Other nonzero exits indicate unexpected test/runtime failure. Nothing here authorizes deploying, merging, applying migrations to hosted services, resetting a remote database or starting a recurring backup.
