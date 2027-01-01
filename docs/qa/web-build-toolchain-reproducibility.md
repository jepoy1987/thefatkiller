# Web build-tool dependency security and reproducible build hardening

Date: 2027-01-01 (Manila). Owner-directed, isolated local verification stacked on draft #65 at `cc0fd50e5034d0aa7b1ad552156a5866cf630302`, parent tree `1be2d12085b8285478ed3cd96239df1e7f3d4ed2`. Main baseline `e4d09b1187378b92263cf8b6fdc70ef1664fdab6`. **GO to review verification tooling; NO-GO for dependency clearance, staging/production promotion or commercial release.**

## Change scope and rationale

Added three scripts and this report only. No dependency, lockfile, web application/middleware, mobile, database, migrations, hosted settings, CI, deployment or scheduled-task changes. 572 materialized existing tracked files matched the #65 baseline byte-for-byte; 50 historical QA screenshots not retrieved and remain in the Git tree. No real accounts, provider credentials, production data, hosted Vercel/Supabase or new registry audit. Existing drafts stay in draft.

- `scripts/web-build-toolchain-audit.mjs`: offline v9 lock-graph scope review and actual installed-package inventory, fail closed on malformed/missing/conflicting archives, unexpected or missing required packages, mobile installation or mismatched package manager/linker. Returns 0 for no scoped archived matches, 2 for residual scoped advisory matches, 1 for invalid evidence/isolation. No risk acceptance flag. Named/version inventory is not binary provenance or a complete SBOM.
- `scripts/test-web-build-toolchain-audit.mjs`: six synthetic positive/negative gate tests; no network or dependency mutation. Uses a disposable filtered install, not the all-workspace install.
- `scripts/web-build-reproducibility.mjs`: exact recorded Node 24.24.0 and lock-pinned pnpm 9.15.0, two cold filtered offline installs with frozen lock, lifecycle scripts disabled and store-integrity verification; independent source copies, explicit local/synthetic environment, isolated home, one freshly generated local-only server-action encryption key shared across the two builds, no hosted credentials. Output directory must be new and outside source. Build input file bytes and lock hash are checked before/after. All emitted files except build cache, diagnostics and timing trace are hashed. Exact raw comparison and narrowly normalized comparison (exact generated build ID and exact checkout path in designated textual outputs only). No arbitrary code/hash/action ID/key normalization. Nonzero on normalized drift. Canonical-path mode moves each completed checkout aside and recreates a fresh one at the same path. Output contains local synthetic artifacts; do not commit, upload, deploy or reuse the synthetic encryption key. Delete disposable copies once private evidence is reviewed.

## Dependency disposition

Owner-approved local archive union of 168 record IDs from Jan 1; no fresh external advisory request or project graph transfer. Lock SHA-256 `b2c080abbad1709d2306b11902711167178a48dd3fed48bfd9d96499ab20cbf8`, unchanged. Same distinct matches as #65:

| Scope | Locked snapshot nodes | Archived records |
|---|---:|---:|
| Member production closure | 74 | 0 |
| Marketing production closure | 56 | 0 |
| Member including tooling/test | 468 | 4 (3 high, 1 moderate) |
| Marketing including tooling/test | 415 | 3 (2 high, 1 moderate) |
| Root tooling | 23 | 0 |
| Mobile including tooling (not installed) | 1018 | 147 |
| Whole lock | — | 148 |

- brace-expansion 1.1.18 via minimatch 3.1.5 (ESLint 8, config/import/react/accessibility plugins and older glob). Archive indicates 1.1.21 or later in compatible 1.x clears all three matching records. No 1.1.21 artifact in existing pnpm v3 cache. Cached 5.1.6 exports a named/default function rather than the callable CommonJS contract required by minimatch 3; incompatible direct override rejected on API inspection, not installed.
- parse5 7.3.0 via member test-only jsdom 26.1.0. Archive indicates >=8.1.1; current jsdom declares ^7.2.1. Fixed parse5 8.1.1 and its entities 9 dependency not cached. Requires compatible jsdom/parser upgrade and six existing DOM suites retained; do not remove or weaken real DOM tests to hide advisory matches.
- No patched artifacts admitted without verified origin/integrity and compatibility. Package metadata from earlier local records is not actual verified package content. No new version or override introduced. To remediate, separately authorize trusted patched artifact acquisition (specific packages only, no dependency graph submission) and compatible upgrade testing. Fresh online advisory clearance requires separate authorization; the present work does not claim it.

Actual filtered store: 424 distinct installed name@version packages, no unexpected packages, no missing required packages, no mobile importer or named mobile toolchain. The gate returned **2 (blocked)** as designed for the four residual web toolchain records. All six synthetic gate tests passed. Recompiled Next artifact trace audit matched previous 49 member/17 marketing trace files, 792/720 unique traced paths, zero missing/outside checkout paths, 15/15 named external packages, zero mobile toolchain and zero archived matches in those named packages. Traces do not represent every bundled module or hosted environment.

## Build and regression evidence

Filtered frozen offline install: 9 of 11 workspaces, all 424 packages reused, zero downloads. **571/571 scoped web/shared tests** (450 member, 27 marketing, 94 shared); lint 9/9, typecheck 9/9; 2/2 baseline builds. Actual local production-mode HTTP: 54/54 existing behavior + 17/17 header groups; 15/15 SSR DOM structure/accessibility smoke checks. Denial-only synthetic loopback Auth stub, no real session test in this turn. No actual browser, hydration, HTTPS or hosted testing; no before/after screenshots since no visual changes. PR #65 native database 1002 pgTAP and concurrency 20/20/MFA/billing/recovery results are inherited unchanged, not rerun because there are no executable application, schema or dependency changes.

Two independent checkout paths: both clean installs and four builds passed, same source digest and installed inventory. Output member 325 files each, marketing 150 each. Raw/normalized differing paths: member **286/237**, marketing **105/86**; route manifests equal, identical local build key but member server-action IDs disjoint. Path-dependent compilation and generated output therefore remain an actual reproducibility issue. Strict and normalized artifact gates failed (not disguised as a successful deterministic build).

Fixed canonical checkout path: repeated two fresh offline installs and four more builds, matched same source digest (`e7bbb6cca290f06d59ea6760d576e38b77168ea383fa6d8d4a844dac4992e44b`) and inventory. Member 325 and marketing 150 files each; raw/normalized differing paths fell to **18/6 member** and **34/4 marketing**. All 79 member action identifiers and associated JSON mappings now equal, all client chunks identical after defined normalization. The remaining three common manifest differences are JSON object ordering (app-build, app-path-routes, server/app-paths); member server-reference JS/JSON ordering also differs, while parsed member action records are equal. The prerender manifests differ in the generated preview configuration; identical parsed content outside this field. No preview keys exported or normalized. Both exact and normalized gates still return **NO-GO**, with exit 2; the rehearsal distinguishes path-dependent builds from nondeterministic serialization/preview generation and does not weaken credentials or artificially claim exact reproducibility. Four total repeated installs reused 424 packages each, zero downloads; all eight repeated app builds succeeded. After verification, the four generated checkout trees containing synthetic build keys were removed; private local logs/fingerprints retained.

## Reproduction (private local outputs only)

Use the exact frozen filtered offline install used above, with a preexisting trusted pnpm store and no hosted environment. From the repo, `node scripts/web-build-toolchain-audit.mjs /private/local/original-audit.json /private/local/remediated-audit.json` (exit 2 expected until findings remediated); `node scripts/test-web-build-toolchain-audit.mjs`. Rehearse with `node scripts/web-build-reproducibility.mjs /absolute/pnpm-9.15.0.cjs /absolute/existing/store /new/private/output`; append `--canonical-path` to control absolute path. Use a different new private output directory for each rehearsal. Do not pass registry credentials or any deployed config. The output is test-only; no hosted release from these artifacts. Reproduce smoke and archived trace evidence using #64/#65 scripts.

## Remaining gates

- Remediate the four web build-tool advisory records with trusted compatible packages; prove no new findings and retain all relevant runtime/DOM/lint tests. Validate actual hosted web install boundaries and current advisory evidence separately.
- Address path-sensitive Next build outputs and remaining serialization/preview differences if exact artifact parity is required for a release-grade reproducible build; canonical path reduced but did not remove drift. Do not reuse local synthetic key or override randomness in production. No exact artifact attestation or signed build provenance claimed.
- Browser and HTTPS security header/CSP, camera/PWA/session, hosting and managed Supabase parity, commercial curriculum/billing, retention/deletion/custody/disaster recovery remain independent gates. Johanna feedback and approved retention monitor through Jan 4 09:00 Manila remain pending (not inspected or changed). Mobile release remains frozen.
- PR #65 and all previous draft PRs remain untouched. This draft is not permission to merge, deploy, promote, change live schedules or access hosted systems.
