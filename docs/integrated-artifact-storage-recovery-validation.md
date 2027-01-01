# Integrated release artifact reproducibility and end-to-end Storage recovery validation

**2 January 2027, Manila. Draft stacked on PR #80, commit 6bf5edf3317ad9b5bd6a332c91466feab001d274. Overall NO-GO for staging promotion or commercial release; local Storage recovery and production-build compatibility PASS, strict independent reproducibility remains open.**

## Safety and scope

Only disposable local environments, synthetic files/JWTs and the previously verified offline Node/pnpm cache were used. No hosted database, provider, Vercel deployment, registry audit, dependency graph upload, application schema/migration, dependency lockfile, CI configuration or existing staging/reviewer account changes. The base source file inventory matched 393 of 443 relevant tracked web/package/tooling paths before changes; the 50 omitted files are historical marketing QA JPG screenshots, not runtime or build inputs. All 51 local SQL migrations and the three existing Storage harness/exporter scripts matched their committed Git blob hashes. Both full-head Storage databases were cloned from the stopped, synthetic-only PR #80 rehearsal and are stopped at completion.

## Build blocker repaired

The independent frozen/offline install reused all 430 packages and downloaded zero; however the member-web worker was killed by local memory pressure during compilation. A lower-memory fallback mounted the verified cached install in a fresh overlay, with no network and fresh HOME/tmp/build outputs. Compilation succeeded but prerender of /admin/support failed because the legacy data client throws before any data access. This was an actual source compatibility defect, not a reason to loosen the legacy guard.

The change adds a server-only page guard that calls notFound() before any legacy data work in 26 quarantined pages. Middleware's existing redirect/deny decisions, the existing legacy data guard, all current consent/authorization logic and server action/Storage restrictions remain unchanged. No legacy feature was activated. The previous page bodies are retained. Two static/behavior tests verify inventory coverage and fail-closed behavior. After the fix, two separate clean-output builds of member web and marketing both passed; each member build completed all 33 prerendered pages. Typechecks, lint and the web/shared tests were repeated.

## Artifact evidence (cache-backed, not two independent installs)

Both fallback builds used the same canonical overlay path, fresh output directories, individual ephemeral synthetic action keys, pinned Node/pnpm and the exact previously verified installed tree. Build inputs and installed tree hashes matched, and both deterministic build IDs matched. The selected build B output was separately reconstructed into a new overlay and its full source, artifact, toolchain and traced-dependency evidence was compared exactly to the retained B evidence: PASS. Credential shape, fresh/distinct values within each output and wrapper consistency passed; the exact action input-to-output binding was not independently checked. No production package or release signing claim is made.

| Evidence | Member web | Marketing |
|---|---:|---:|
| Clean-output builds A and B | 2/2 | 2/2 |
| Artifact files per build | 434 | 168 |
| Raw differing paths | 173 | 16 |
| Trace mapping differences | 7 | 0 |
| Trace file differences | 63 | 11 |
| Trace directory differences | 0 | 0 |
| Build ID match | Yes | Yes |

The member output included 44 missing-or-extra paths and 125 blocked content differences; the website included one blocked content difference. Fresh credentials and manifest object ordering explain some differences but not all. Exact cache-backed byte gate is **FAIL**. Independent-install strict gate was not completed (resource limitation). Do not normalize away unknown/credential differences, reuse production secrets, override the existing strict gate, or label the reconstructed output as a production-releasable artifact.

The new local comparator checks retained artifact inventory, raw bytes, modes and hashes, source/toolchain/install equality, trace mappings and differences without printing credential values. It explicitly returns releaseReady=false. Three synthetic comparator unit tests passed (exact, differing, tampered/missing/extra/wrong-input).

## Real end-to-end local Storage HTTP recovery: PASS

The previously verified native Supabase Storage service was started separately against two distinct empty full-head loopback PostgreSQL instances, using separate file backends and locally generated ephemeral credentials. The existing exporter uses the real service-role-only inventory and current-fence SQL functions through the existing role-scoped local SQL adapter; all file uploads, GETs and deletions used actual Storage HTTP, not a mock. No hosted PostgREST, S3, commercial backup destination or full Auth restore was exercised.

- Source: uploaded and read 9 synthetic JPEG files. Own, cross-account and public legacy download attempts were denied.
- Restored the exact logical application reference snapshot to the independent database (not a full database/identity backup). Replaced-object and account-deletion stale candidates were refused.
- Existing exporter admitted 4 eligible files; expired, completed, orphan and deleting-account files (5 total) excluded.
- Real exporter and manifest verified all 4 files. Same-size corruption and a missing archived file were rejected. Restored clean synthetic copy revalidated.
- Real destination Storage HTTP upload and download verified 4/4 files byte-for-byte and by SHA-256. All 5 excluded files stayed absent; old member and anonymous paths remained closed.
- Source and destination object cleanup through the real Storage API completed, with zero synthetic Auth users and zero Storage metadata rows remaining. Servers stopped.
- Reusable harness: supabase/verification/integrated_storage_recovery.py. Supply two distinct empty, explicitly authorized disposable loopback full-head databases with inactive cron, native Storage binary, fresh temporary JWT/database credentials and empty file backends; follow the existing native media rehearsal setup. The script refuses non-loopback, nonempty, same-directory, partial-stack or active-cron databases. Do not use hosted URLs, real media or customer accounts.

## Regression and release gates

- Latest current-head database contract from #80: 45 suites, 1,902 passing assertions and 25 billing/9 privacy race groups; this draft does not modify database logic. Storage-specific actual end-to-end tests were freshly run against the full head.
- Fresh member web 497 tests, marketing 27 tests, shared packages 94 tests; web/website lint and typechecking plus seven package typechecks passed. The initial web test run omitted a migration fixture from the temporary overlay; the complete rerun used all 51 exact migrations and is the authoritative result.
- Strict byte reproducibility and full production-equivalent managed-builder artifact admission remain blocked. Keep the release gate fail-closed. A separately authorized owner decision about immutable artifact admission would require a verified source-bound selected package, platform/runtime parity, independent review and proof of safe staging rollback. No promotion is inferred from the local reconstructed evidence.

## Earliest staging review checkpoint

The last authorized retention monitoring schedule ends **Monday, January 4, 2027, 9:00 AM Manila time (UTC+8)**. This is the earliest conditional review checkpoint, not an automatic deployment date. Actual final heartbeat/expiry/stop and count-only outcomes were not read this turn. Preserve the currently approved reviewer candidate until Johanna finishes or explicitly agrees to move to a replacement. The new tracking-only contract deliberately limits existing Premium/legacy capabilities and requires owner/professional/legal review of the intended staging scope. Before a staging update: reconcile monitoring and Johanna feedback; approve bounded staging-only migration/build/rollback plan, verify remaining artifact admission and exact source gates, confirm synthetic/reviewer eligibility and essential access; then obtain explicit owner authorization. No production or commercial release is authorized. Keep PRs #47–80 and this new PR as drafts.
