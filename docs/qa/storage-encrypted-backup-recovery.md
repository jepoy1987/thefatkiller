# Encrypted Storage backup and recovery validation

Owner-directed verification-only draft stacked on PR #57 (43d3b51842ed581746745fba059d3e78357a93f9). **Local synthetic rehearsal: PASS. Hosted release gate: NO-GO.** No application, exporter, migration, policy, workflow, configuration or dependency changes. No hosted access, customer media, real credentials, deployment, merge or live cleanup.

## Environment and scope

Fresh native PostgreSQL 15.20, Auth v2.200.0-r0, Storage v1.112.34-r0 (local file backend), private loopback listeners, temporary local-only credentials. All 45 existing migrations applied to the disposable cluster. Four synthetic members and nine 8x8 JPEGs. The exact existing exporter and verifier in scripts/storage-backup.py execute real age v1.4.0 encryption/decryption and native Storage HTTP; only the PostgREST RPC transport is adapted to local role-scoped SQL via the existing ActualSource test helper.

Official age release artifact age-v1.4.0-linux-amd64.tar.gz, SHA-256 63d2f666efd5456eff86c956449ecb322f2b6eb6c5a5af4714ebb318650867cd, matched the GitHub release asset digest before extraction. See https://github.com/FiloSottile/age/releases/tag/v1.4.0. Two independently generated ephemeral recovery identities; key material never logged or committed. Synthetic files only. Archive and identity mode 0600, private scratch; no real encrypted work volume was validated. The cold local database archive is separate and not encrypted by this media exporter.

## Executed evidence (2027-01-01 Manila)

| Check | Result |
|---|---|
| Full pgTAP suite | 1,002/1,002; 38 files |
| Existing backup unit suite | 8/8 |
| Native encrypted recovery runner | 18 PASS checkpoints; exit 0 |
| Actual export | Four eligible files; two separate age archives; exact counts and bytes; ciphertext header, no fixture plaintext found, private modes |
| Wrong verification identity, candidate count, individual/total byte bounds | Four failed exports; no final archive or temporary plaintext work residue |
| Wrong recovery identity, modified ciphertext, truncated ciphertext | Rejected for both archives |
| Manifest/retention | Exact source path, owner, bytes and SHA-256; earliest food expiry encoded; expired food manifest rejected even when successfully encrypted; expired encrypted fixture pruned and current food/progress preserved |
| Independent cold local DB restore | 105 relation fingerprints, exact schema and roles; local restore fingerprint check ~0.51s (not an RTO guarantee) |
| Real Storage recovery | Four exact files uploaded into empty independent backend after deletion reconciliation; owner reads match; cross-owner/anon/public denied; completed/expired/deleting/orphan files absent (5) |
| Source preservation and cleanup | All nine source bytes unchanged; no generated age identities, decrypted copies or media archives retained in temporary directory; services stopped |

Initial two bootstrap attempts failed before database tests (incorrect native Postgres path, then Python absent from minimal PATH). Third fresh isolated run completed without weakening checks. Python compilation and shell syntax pass. Full frontend, concurrency, hosted Supabase/CDN/S3, actual offsite restore and production key custody not exercised. Local DB fixtures and cold archive remain owner-only synthetic scratch; no claim of secure physical erasure or encrypted scratch volume.

## Release conditions

- Approve a genuinely encrypted work volume and private destination, independently controlled offsite copies, authenticated backup provenance, tested key custody and key-loss/rotation plan. age recipient encryption protects archive confidentiality and integrity against ciphertext corruption; it does not establish sender identity by itself.
- Current prune implementation depends on the archive filename; current verification checks individual food expiry rather than binding the group-level delete_by and filename to earliest expiry. Treat archive retention metadata/provenance reconciliation as a separate pre-release requirement. Do not regard local pruning as proof of retention enforcement across replicas, offsite copies, or renamed files.
- Separately validate real hosted backup and recovery, key handling, removal of expired/deleted content across copies, and recovery-time/point objectives; preserve prior revocation release gates. Never restore data absent a current authoritative eligibility check and approved recovery plan.

## Reproduce

Use a fresh private directory outside the repository with independently verified native bundles and age v1.4.0 binaries, local Python/Pillow and pg_prove. No hosted environment, linked CLI project, or existing data.

    env -i HOME="$HOME" PATH="$PATH" \
      TFK_POSTGRES_BUNDLE="/path/to/verified/postgres" \
      TFK_AUTH_BUNDLE="/path/to/verified/auth" \
      TFK_STORAGE_BUNDLE="/path/to/verified/storage" \
      TFK_AGE_BIN="/path/to/verified/age" \
      TFK_AGE_KEYGEN="/path/to/verified/age-keygen" \
      bash supabase/verification/storage_media_rehearsal.sh "/new/private/encrypted-recovery" --encrypted-recovery

    python scripts/test-storage-backup.py

Keep PRs #47–57 in draft. No hosted changes or deployment authorized.
