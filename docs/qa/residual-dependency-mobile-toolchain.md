# Residual dependency security and mobile toolchain compatibility

Date: 2027-01-01 (Manila). Owner-directed local-only draft, stacked on #62 at `87965b7b8dac31d9f10ae58fb23bb170564f5b67`. **Local compatibility PASS; full dependency clearance and hosted release NO-GO.** Existing PRs remain drafts. No staging/production access, deployments, changes to databases, provider payments, scheduling, release protection, or mobile features.

## Change contract

- `apps/mobile/metro.config.js`: allow hierarchical resolution of pnpm package-local symlinks (previously Metro only searched two root paths). Keep workspace watch folder and nodeModulesPaths.
- `apps/mobile/package.json`: directly declare Babel runtime 7.29.7, SDK-compatible Expo Metro runtime ~3.2.3 and Expo asset ~10.0.10. All three were already present at these versions in the exact #62 lock; no new package versions or Expo/React Native/React upgrade. Expo Router's nested runtime now resolves, Babel-generated helpers resolve from application code, and direct loading of Metro config can resolve the asset hashing plugin.
- Root `package.json` and `pnpm-lock.yaml`: parent-specific overrides for execa 1.0.0 > cross-spawn 7.1.1 (previously 6.0.6), make-dir 2.1.0 > semver 6.3.2 and npm-package-arg 7.0.0 > semver 6.3.2 (previously 5.7.2). These are **major transitive substitutions**, outside the original parent's declared major range, selected only after actual parent API compatibility tests. Reuse existing Git-verified package integrity/snapshot entries, update exact dependency edges, remove obsolete cross-spawn 6, semver 5 and four exclusively orphaned snapshots (nice-try, shebang-command, which, shebang-regex). No unrelated re-resolution, patched code, or new third-party artifacts. Explicit Linux compatibility proof, not a Windows toolchain certification.
- `apps/mobile/tests/toolchain-compatibility.test.js`: six actual dependency/config/parent behavior tests. No new app feature or test credentials.
- This document. No application business logic, web/marketing files, shared code, database, migrations, auth policies, scripts, CI workflows or deployment configuration changed.

The originally proposed glob 10 > minimatch 11 override was rejected: while export worked on the existing SDK and linking fixes, this substitution returned no files during an actual glob fixture test. Reverted the override, restored all its original lock edges and verified the original compatible glob behavior. Do not force this major upgrade. The initial Metro direct-config test also discovered the missing expo-asset direct link; after adding the SDK-pinned existing asset package, all six tests pass. Frozen-lockfile installation was repeated offline with lifecycle scripts disabled.

## Local archived advisory evidence

Owner explicitly selected archived local advisory evidence instead of submitting the project dependency graph to the public advisory registry. A fresh audit attempt was blocked by the environment; no fresh result was available or relied on. Public package metadata lookups initially available for individual packages are not an advisory audit; a later batch lookup was also blocked and was not retried. No new third-party artifacts were downloaded or installed. Compare the same union of 168 registry advisory record IDs from Jan 1 as #62, by exact locked versions and graph reachability; distinct records, not exploitability or deployed CVEs. Record-level baseline recomputed using the same method.

| Scope | #61 | #62 | Candidate | Candidate critical/high/moderate/low |
|---|---:|---:|---:|---|
| Complete lock graph | 168 | 152 | 148 | 2/80/44/22 |
| Member web production closure | 0 | 0 | 0 | 0/0/0/0 |
| Marketing web production closure | 0 | 0 | 0 | 0/0/0/0 |
| Member web including tooling | 22 | 4 | 4 | 0/3/1/0 |
| Marketing web including tooling | 16 | 3 | 3 | 0/2/1/0 |
| Mobile including tooling | 162 | 151 | 147 | 2/79/44/22 |
| Root tooling | 0 | 0 | 0 | 0/0/0/0 |

No new matching records; removed the cross-spawn 6.0.6 critical/2 high and semver 5.7.2 moderate matching records. All 74 member runtime and 56 marketing runtime dependency snapshots and edges unchanged. Mobile closure 1,024 -> 1,018 snapshot nodes, direct runtime declarations reuse reachable nodes. The archive matches still include Expo/Metro/native tooling and are not equivalent to vulnerabilities in the emitted mobile bundle.

Two critical record matches remain: tar 6.2.1 (GHSA-23hp-3jrh-7fpw) and shell-quote 1.10.0 (GHSA-pqg4-j6r4-53mv). No cached compatible fixed artifact; tar additionally requires a major migration. Older ws, XML parsing, node-forge, undici, and other native tooling and remaining brace-expansion/parse5 web tooling findings remain pending. Do not treat zero archived matches in the production web closure as a fresh or exhaustive security clearance. Do not override incompatible dependencies simply to decrease counts. A supported mobile SDK/toolchain upgrade and trusted artifacts, plus fresh advisory evidence (only if separately authorized), should be reviewed before release. A later advisory scan is not authorized by this local-only task.

## Local test evidence

| Suite | Final result |
|---|---|
| Exact pnpm 9.15 frozen offline install | PASS (lifecycle scripts disabled) |
| Mobile toolchain tests | 6/6 actual tests, previously 0 |
| iOS and Android local Expo export | 2/2, actual Hermes bundles 3.19 MB and 3.18 MB respectively; 15 assets, placeholder loopback configuration |
| Application/shared unit tests | 568/568 (441 member, 27 marketing, 94 shared, 6 mobile tooling) |
| Workspace lint / typecheck | 10/10 each |
| Member and marketing production-mode local builds | 2/2, pre-existing Edge Runtime/cache warnings |
| Full local DB pgTAP | 1,002/1,002, 38 files, all 45 migrations + seed |
| Messaging / admin concurrency / post-lock | 3/3, 20/20, 8/8, no safety failures |
| Native Auth MFA and audit log | 12/12 checkpoints, 47 bounded denial events |
| Provider event / signed HTTP / retry DLQ / signed worker | 16/16, 6/6, 9/9, 6/6 |
| Populated migration upgrade, rollback and recovery clone | PASS; 17 original projections, 105 relation/schema/role fingerprint coverage, repeated core regression PASS |
| Storage privacy and legacy URL/orphan recovery | 55/55 and 69/69 |
| Encrypted custody/offsite and durable deletion retirement | 40/40 and 35/35 checkpoints |
| Storage media restore | 16 checkpoints; four exact JPEGs restored with five exclusions |
| Backup unit tests | 36/36 |
| Native compilation, signing, physical devices, Windows cross-spawn | NOT RUN; no device/native binary release certification |

Native database services use freshly initialized official PostgreSQL 15.20, Auth v2.200.0-r0 and Storage v1.112.34-r0 on isolated loopback-only interfaces; synthetic fixtures and signed events only. Fixture counts unchanged where verified, all rehearsal databases stopped. No physical hosted backup erasure or live recovered DB activated. After testing, 559 existing source/config/doc blobs exactly match #62, four existing files intentionally modified, two new files; 50 historical screenshots not retrieved, not runtime inputs.

## Release decision and recommendation

- **GO** for review of the isolated compatibility corrections and partial archived-advisory reduction. Mobile JavaScript export blocker is resolved; this is a tooling fix, not new mobile functionality or proof of a signed iOS/Android build.
- **NO-GO** for dependency clearance or mobile native launch: remaining two critical and other high matches, unverified fresh advisory scan, Windows parent compatibility, supported Expo SDK migration, native build/signing + device QA. Keep remaining web shared tooling findings open as well.
- All hosted gates in #62's integrated audit remain outstanding: Supabase managed RLS/exposed schemas/auth parity, member consent reconfirmation and owner-issued administrator grants, actual billing sandbox and worker/alert validation, storage legacy URL revocation/provider copies, encrypted real offsite/operational key custody and retention/recovery evidence. Prior local synthetic proofs do not discharge hosted gates. Johanna's feedback and retention monitoring review remain separate; no hosted monitoring inspection or changes during this work.
- Next owner decision: authorize a separate controlled SDK/native toolchain upgrade and trusted patched package acquisition, or keep mobile release explicitly frozen while pursuing scoped web release gates. Do not mark ready, merge or deploy this stack until separately authorized. If new advisory data is needed, obtain explicit approval before submitting any dependency graph externally.
