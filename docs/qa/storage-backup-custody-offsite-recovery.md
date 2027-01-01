# Backup retention integrity, key custody and offsite recovery hardening

Owner-directed draft stacked on #58 (28f456973d977e3e9b8bfdd4c8371cd0df122048). **Local synthetic rehearsal PASS. Hosted release gate NO-GO.** No staging or production access, deployments, database migrations, policies, workflows, credentials or scheduler changes. No customer data.

## Changes

- Strict encrypted archive contract: one group per archive, canonical run/filename, exact earliest food expiry (including original fractional seconds), progress without food deadline. Contents and file hashes still verified. Existing filename-only dry-run is diagnostic; destructive `prune-food --apply` is deliberately disabled. This is an operations CLI compatibility change, not a deployed change.
- Offline custody tool uses a separately controlled Ed25519 signing identity (OpenSSL). The signed per-run inventory contains only run/group, name, exact original expiry, ciphertext byte size/SHA-256 and SHA-256 of the verified native age public recipient. No customer IDs or paths, keys, URLs or media. Seal requires the archive count from trusted exporter completion, private run/work directories and a private recovery identity. Pin the public signing key independently and pass the trusted expected run ID to reject a substituted catalog. Age encryption by itself is not producer authentication.
- Verify every copy against the signed inventory before considering any deletion; reject unexpected/renamed, missing current, symlink or altered archives. Dry-run by default; explicit apply prunes only signed expired food archives with revalidation, preserving progress. Missing expired entries allow replay. Operator must exclusively control each directory; this is not an atomic distributed deletion protocol.
- Reuse the #58 isolated native test runner and update operational runbook. Run a local offsite-directory simulation and separately controlled key custody/escrow and rotation exercises.

## Executed evidence (2027-01-01 Manila)

Fresh native PostgreSQL 15.20, Auth v2.200.0-r0 and Storage v1.112.34-r0, all 45 migrations, verified official age v1.4.0 release, OpenSSL 3.5.10 (Ed25519). Four synthetic members, nine generated JPEGs; the test adapter substitutes only RPC transport, running real role-scoped SQL, real local Storage HTTP, exporter, encryption, decryption and detached signature verification.

| Check | Result |
|---|---|
| Full pgTAP suite | 1,002/1,002 (38 files) |
| Existing backup units and new custody units | 8/8 + 8/8 |
| Full native encrypted/custody recovery | 40 PASS checkpoints; exit 0 |
| Receipt trust | Wrong pin/run, edited catalog, invalid signature, wrong/missing/permissive identity, unexpected archive count refused |
| Cryptography and provenance | Real age ciphertext; independent Ed25519 signer; signed recovery recipient fingerprint; wrong key, altered/truncated ciphertext and validly encrypted inconsistent group/retention or filename refused |
| Simulated offsite integrity | Independently copied local directory reconciled using separate trusted receipt; renamed, altered or missing current archive refused |
| Rotation and escrow | Separately generated new key cannot open historical archive; old key cannot open new encryption; escrow transfer recovers after removing active recovery and signing keys |
| Independent DB restore | 105 relation/schema/role fingerprints exact (~0.55s local fingerprint restore, not a hosted RTO) |
| Independent Storage recovery | Primary archive path unavailable; verified offsite copy restored four media files byte-for-byte; five exclusions absent; owner allowed, cross-owner/anon/public denied |
| Retention | Old destructive filename-only interface refuses; exact signed deadline, dry-run, apply and replay verified on both copies with test clock; progress preserved |
| Source and cleanup | All nine source bytes unchanged; temporary age/signing identities, media archives and decrypted copies removed; local services stopped |

First run passed DB/crypto/restore but stopped when the test harness caught the wrong imported exception class for the legacy prune refusal. Corrected the assertion handler, then completed fresh runs; final run includes escrow loss simulation and signed recipient fingerprint with no weakened assertions. Python compilation/shell syntax pass. Full frontend/billing/concurrency suites not rerun (no app or SQL changes).

## Operational prerequisites and NO-GO gates

- Simulated copies and key/escrow directories were on one local filesystem, not an independent physical offsite service or failure domain. No cloud provider, object-lock/versioning, live lifecycle policy, real key vault, dual control, encryption of temporary work volume or database archive validated. Synthetic database cold archive and owner-only fixtures remain outside Git; no claim of physical secure erasure. Do not use real data in this runner.
- Trusted signer must validate the exporter completion, expected run and private directory independently, before signing. Expected run inventory and public key pin must come from trusted control plane, not the archive location. Protect evidence and key metadata; do not treat a signed catalog as independent proof that the original producer was authorized or that all expected runs have been discovered. Current seal workflow does not implement hardware-backed signing or enforce separation of operators.
- Acquire exclusive lease on each copy and suspend writers during reconciliation/prune. A mismatch blocks automated deletion and requires immediate controlled retention incident response (not indefinite retention). No atomic cross-copy deletion, independent durable audit/tombstone ledger or deletion confirmation across versions/backups; no automatic progress expiry/account-deletion/early food-completion invalidation implemented in this draft. Require authoritative deletion and completion reconciliation and provider lifecycle on all copies before hosted activation.
- Approve encrypted work media, separate key custodian and escrow, controlled signing and rotation, offsite failure-domain/budget, trusted independent inventory and retention enforcement, and a real recovery rehearsal with measured RPO/RTO. Preserve #56–58 privacy and revocation gates. No rollout authorized.

See [updated backup runbook](../operations/backup-restore-runbook.md). Reproduce using the #58 clean-environment native runner, with official age/age-keygen and OpenSSL available:

    python scripts/test-storage-backup.py
    python scripts/test-storage-backup-custody.py
    # Supply preverified native bundles and TFK_AGE_BIN / TFK_AGE_KEYGEN as in #58.
    bash supabase/verification/storage_media_rehearsal.sh /new/private/custody-rehearsal --encrypted-recovery

No credentials, synthetic key, signed catalog, archive or generated fixture included in the PR.
