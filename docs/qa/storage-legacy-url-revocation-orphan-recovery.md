# Legacy signed URL revocation and orphaned media recovery rehearsal

Owner-authorized verification-only draft stacked on PR #56 (bd5cf84b32e9348bb1ad403f7157be2842b0d148). **Native local rehearsal PASS; hosted release gate NO-GO pending separately authorized hosted verification/revocation.** No application/worker/migration/policy/config/dependency/schedule change. No staging or production access, key rotation, credentials, customer media, deployment or live cleanup. Only the verification runner/mode and this report change.

## Why this rehearsal

PR #56 stops new member signing and revokes fresh authenticated private-media reads upon deletion, but found that already-issued bearer links could remain valid and a pre-existing signed upload could create an orphan after Auth deletion. Supabase documents its hosted dedicated Storage URL signing keys and project-wide rotation/revocation, and that signed upload consumption skips RLS. See:
- https://supabase.com/docs/guides/storage/security/signing-keys
- https://supabase.com/docs/guides/storage/security/permissions

The native single-tenant build supports a different compatibility path: a URL-signing JWK selected by the local JWT_JWKS configuration, and a legacy no-kid signature verified using the local AUTH_JWT_SECRET fallback. Do not infer from this test that a hosted project uses that fallback. Do not rotate hosted Auth or Storage keys on the basis of this rehearsal alone.

## Actual local rehearsal

Use preverified native PostgreSQL 15.20, Auth v2.200.0-r0 and Storage v1.112.34-r0 with the file backend, private scratch, loopback-only random ports, ephemeral password and JWT/signing material. Fresh native platform bootstrap, then apply 44 original migrations. Native Auth creates three example.test identities (deleted, active, queued). Synthetic 8x8 JPEGs only. All signed links are minted by real local HTTP endpoints; no tokens forged for the capability tests. No redirect/proxy or external URL. Service-role access uses ephemeral local JWTs only. All Storage restarts use the same local listener, database and backing files; old links are tested against unchanged surviving files or unused upload paths while their expiry remains in the future. Logs/keys/bytes remain in private scratch outside Git.

1. Start native Storage with the clean wrapper's local Auth fallback secret and no separate URL key. Generate genuine unkeyed progress/food read links, member progress upload links and trusted service food upload links. Verify pre-deletion read; introduce random HS512 dedicated K1 using native single-tenant config and restart. Unkeyed reads still work; K1 creates real keyed download/upload capabilities. No signing secrets recorded in report.
2. Apply the additive PR #56 privacy migration to the populated database. New member signing and stale JWT reads are denied. Request actual account deletion under the synthetic member role, invoke existing service-only worker claim/inventory/ready/prepare and real Auth admin delete; remove exact media via Storage API. Old read link stops working after removal, but pre-existing fallback and K1 signed upload links create real synthetic orphan objects even after Auth deletion.
3. Shut down K1 process and start K2 (complete replacement of the single configured URL-signing JWK, same Auth fallback secret). Both progress and food K1 download links fail with signature denial despite intact underlying files. Unused K1 progress and trusted food upload links fail signature verification and leave no object. Positive controls: K2 trusted read links work, and old genuine active Auth JWT still reads. **Unkeyed fallback downloads and upload links, including trusted food upload, remain usable with K2**; two further orphan files are created. This is a measured native compatibility limitation, not a claim about hosted behavior.
4. Stop original Auth and Storage; replace the local disposable fallback secret and restart Auth and the same Storage endpoint with K2. Old unkeyed progress/food downloads and unused upload links fail signature verification; neither unused upload path gains metadata/bytes. K2 trusted download and upload controls work, old genuine active Auth token is denied, and the active member's original refresh token obtains a fresh genuine Auth token that reads both intact private media files. New member signing remains denied. This is a configuration-based native restart test, **not a rehearsal of the hosted key-control-plane rotation/revocation API**. The local fallback replacement intentionally disturbs old access tokens; actual hosted Auth rotation would require a separate impact analysis and owner approval.
5. After both local signing classes are invalidated, inventory only the two private bucket metadata sets using read-only SQL. Classification uses canonical owner folder and UUID file-name shapes, matching Storage owner_id when present, live Auth existence, pending deletion queue, exact app references and unexpired reservations. For the native synthetic sample, exact known deleted-owner paths are the only candidates for cleanup. Never list/copy real media. The dry run changes no inventory. Live owner even without an app reference, reservation, referenced media, queued worker target, malformed path, and conflicting owner metadata are protected or held for review. Existing backup RPC returns only the live eligible references, not orphan media.
6. Re-upload one candidate via actual service API after dry run, proving an old receipt's ID/version/timestamp/owner fingerprint is stale. Re-read candidate eligibility and unchanged fingerprint for the other three before API deletion; stale candidate remains until a fresh local re-review and matching observation. Remove exact four synthetic orphans (three progress, one food) using trusted Storage API only, verify missing metadata and byte denial, and dry-run again (zero eligible missing-owner orphan candidates). Seven protected/held media byte and metadata fingerprints remain unchanged. Replay revoked historical progress and food upload links; signature verification denies both and none of the four cleaned objects resurrect. After evidence, clean exact synthetic controls only and stop Auth/Storage/database processes.
7. Run all 38 existing pgTAP suites against the clean recovered DB. No new persistent SQL objects or database schema changes beyond the existing 45 migrations. 120 existing migration/test/script/verification blobs matched PR #56; only the wrapper gets a new explicit local-only mode and the new Python test, plus this report.

## Final native results

| Check | Result |
| --- | --- |
| Existing immutable application migrations | 45/45 |
| Genuine Auth/Storage/SQL rehearsal assertions | 69/69 (includes expected legacy limitation observations) |
| Full pgTAP | 1,002/1,002 (38 files) |
| Dedicated K1 to K2 replacement | Old keyed downloads 2/2 and unused progress/food upload links 2/2 rejected by signature verifier |
| Active Auth during dedicated-only rotation | Original JWT accepted |
| Dedicated replacement alone (old unkeyed class) | **Insufficient**: native fallback downloads and legacy progress/food upload still work |
| Local fallback replacement | Unkeyed download 2/2 and unused progress/food upload 2/2 denied, K2 positive controls remain usable |
| Actual Auth after fallback replacement | Prior access token denied, active refresh issues usable fresh token |
| Real orphan inventory and recovery | Four orphan objects identified and removed; three progress, one food |
| Changed-object receipt | API replacement detected; old receipt not used; fresh review required |
| Protected / held media | Seven objects exact bytes and metadata fingerprints unchanged |
| Post-cleanup orphan scan and replay | Zero eligible missing-owner candidates; revoked progress and food uploads denied and no object resurrected |
| Application, Auth and Storage synthetic cleanup | Exact fixture accounts/objects removed; Auth users and storage.objects empty; local services stopped |

First run reached classification but failed on the backup candidate adapter using name instead of object_path. Corrected to reuse the original adapter identity helper. Second run passed 60 checks, final run extended to food signed upload and passed 69. No test condition weakened. Python compile and shell syntax checks pass. Frontend build/lint/typecheck and prior full concurrency suites not rerun (no app/SQL changes); encryption/offsite recovery, hosted CDN/gateway/S3 and per-replica key propagation remain untested.

## Release gate and operational guardrails

Do not use this synthetic runner as a hosted cleanup tool. Missing Auth owner alone is not evidence of intentional deletion in a partially restored system. Require separately verified deletion evidence and independently reviewed target/retention/age criteria, two bounded inventories and a reviewed deletion manifest. Hold malformed/conflicting owner records, live accounts, active reservations/references and pending worker targets. Ensure restore and upload/retry writers are quiesced, then revalidate object ID/version/update time/owner and current references immediately before supported Storage API removal; SQL-read + API delete is not an atomic compare-and-delete. Do not automatically delete ambiguous or newly changed records. SQL metadata inventory does not detect backend bytes without metadata, noncurrent versions, unfinished multipart uploads, CDN caches or external copies/backups; those require separate authorized checks.

For future rollout, separately seek approval for:
- Inventory all member/trusted signed URL issuers and actual capability classes in approved staging; confirm the hosted service version, dedicated key identifiers/legacy validation behavior and all signed consumers. Use redacted synthetic fixture tokens only.
- Deploy authenticated reader, apply PR #56 privacy migration, establish a controlled write/restore window, rotate/revoke **Storage URL signing keys** using supported hosted control plane, then prove old reads against still-existing private bytes and unused old uploads fail because of signature rejection, not mere expiry/missing/conflict. Validate all replicas/CDN and fresh authorized Auth/Storage controls. Project-wide signing-key changes affect legitimate existing signed URLs. Do not assume Auth JWT rotation is required or sufficient on hosted systems.
- If hosted unkeyed fallback exists and remains accepted, obtain platform-supported revocation guidance. If no targeted revocation, only an independently verified maximum capability lifetime drain plus no-new-issuance and orphan reconciliation, or a separately approved full credential/session transition with rollback/impact plan, can close that gate. No assumption that the old app's one-hour download TTL bounds every capability. Never restore a revoked key casually: it can reactivate remaining unexpired bearer tokens.
- After actual revocation (and cache/in-flight drain), conduct separately approved read-only orphan review and exact service-API cleanup; confirm no resurrection; reconcile historical backups/deleted-account data and complete encrypted/offsite recovery. Cannot claw back previously downloaded media.

## Reproduce

Use fresh private scratch outside checkout; verified native bundles already installed. Requires Python/Pillow, pg_prove, shell and native services. No hosted env or linked CLI project.

    env -i HOME="$HOME" PATH="$PATH" \
      TFK_POSTGRES_BUNDLE="/path/to/verified/postgres" \
      TFK_AUTH_BUNDLE="/path/to/verified/auth" \
      TFK_STORAGE_BUNDLE="/path/to/verified/storage" \
      bash supabase/verification/storage_media_rehearsal.sh "/new/private/legacy-rehearsal" --legacy-revocation

All existing PRs #47–56 remain drafts. No real key was changed or requested. No merge or deployment authorized.
