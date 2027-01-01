# Integrated dependency security remediation and release gate reconciliation

Date: 2027-01-01 (Manila). Owner-directed, draft only. **Local regression evidence: PASS except mobile export (pre-existing); security clearance and release: NO-GO.** No staging or production access, hosted changes, scheduled jobs, payment, provider calls, customer data, branch protections, deployments or merges.

## Exact scope and change contract

Base: draft #61, `e8af9eac0291e7fdbac055ad1b9d5c165af58428`. PRs #47–61 remain independent drafts. #46 (`cc80d6447866144cc11e3048aa8a3f88882f6729`) remains unchanged and is not merged. The #43-to-#61 comparison contains no package manifest, workspace or lockfile changes, so #46's two exact Git-verified blobs are a compatible dependency baseline. This PR intentionally brings those fixes forward, then adds five narrowly version-scoped, same-major overrides.

| Dependency | Superseded lock version | Replacement |
|---|---:|---:|
| cross-spawn | 7.0.6 | 7.1.1 |
| js-yaml | 4.3.2 | 4.3.3 |
| semver | 6.3.1 | 6.3.2 |
| semver | 7.8.5 | 7.8.6 |
| ws | 8.21.3 | 8.23.4 |

#46's 13 parent/version-specific overrides are preserved. Five existing patched resolution/snapshot entries from #46 are reused; exactly 22 references to superseded versions redirected (3/1/7/10/1 respectively), five obsolete entries removed from both package and snapshot maps. No unrelated dependency resolution. An initial offline full lock re-resolution was blocked by uncached React Native metadata. The minimal graph update uses already verified #46 package integrity and snapshot entries, and pnpm 9.15.0 accepted and installed the final frozen lockfile offline (lifecycle scripts disabled). No new packages downloaded. Node 24.24.0. Existing overrides, all importer manifests, application code, shared package code, migrations, database functions, workflows and deployment configuration unchanged. No major dependency overrides or mobile feature changes.

## Advisory comparison

The local advisory inputs are the archived registry audit reports captured earlier on 2027-01-01, from the original integrated dependency lock and from #46's final remediation check. Compare the union of their 168 distinct registry **record IDs**, using semver ranges against exact locked snapshot versions; walk all importer dependencies/optional dependencies, dev dependencies where requested, workspace links and npm aliases. Counts are distinct matching records per closure, not counts of paths, unique CVEs or exploitable deployed vulnerabilities. No online registry audit was performed during this isolated run. The previous audit's 143 mobile count used a different deduplication/graph calculation; do not compare it directly with these record-level counts. The baseline below is recomputed using the same method as the candidate.

| Scope | #61 | #46 dependency baseline | Candidate | Candidate severity (critical/high/moderate/low) |
|---|---:|---:|---:|---|
| Full locked workspace | 168 | 163 | 152 | 3/82/45/22 |
| Member web production graph | 0 | 0 | 0 | 0/0/0/0 |
| Marketing web production graph | 0 | 0 | 0 | 0/0/0/0 |
| Member web including tooling | 22 | 4 | 4 | 0/3/1/0 |
| Marketing web including tooling | 16 | 3 | 3 | 0/2/1/0 |
| Mobile including tooling | 162 | 162 | 151 | 3/81/45/22 |
| Root tooling | 0 | 0 | 0 | 0/0/0/0 |

No newly matched advisory record IDs in any audited closure. All 74 member production and all 56 marketing production snapshot nodes, including dependency edges, unchanged. Mobile graph changes only through compatible locked transitive tooling updates; no mobile manifest changes. The mobile production dependency closure includes Expo/Metro/native build tooling and is not evidence that all matching packages are included in a shipped app. No claim of security-clean web/monorepo: a fresh online registry scan, validated deployment artifact/SBOM and risk review are still needed.

Remaining P0 record matches include tar 6.2.1, shell-quote 1.10.0 and cross-spawn 6.0.6 in the Expo/native dependency closure. Same-major patched artifacts needed for shell-quote and cross-spawn 6 were not present in local cache; tar requires a major migration to clear the archived P0 match. Remaining web tooling findings: brace-expansion 1.1.18 (shared with mobile), JSDOM parse5 7.3.0. No compatible patched artifacts for those versions in the local cache. Do not substitute a new major to force an audit count down. Mobile other high-risk categories include older ws, node-forge, undici, XML parsing and validation dependencies. Verify the currently maintained SDK path and dependency compatibility, then resolve residual advisories in an explicitly approved separate mobile/toolchain task. Do not accept all remaining findings as harmless simply because they are in tooling.

## Local regression

Fresh official native Supabase PostgreSQL 15.20, Auth v2.200.0-r0 and Storage v1.112.34-r0 in isolated loopback-only instances, all 45 migrations + seed. No real secrets or customer data; signed events and files synthetic.

| Suite | Result |
|---|---|
| pgTAP | 1,002/1,002 assertions, 38 files |
| Messaging concurrency | 3/3 |
| Administrator case and billing concurrency | 20/20, zero safety failures |
| Post-lock authorization revalidation | 8/8 |
| Real native Auth MFA and revocation | 12/12 checkpoints |
| Bounded audit log | 47 denial events verified |
| Provider reconciliation / signed HTTP-to-SQL | 16/16 and 6/6 groups |
| Retry/DLQ recovery / signed retry worker | 9/9 and 6/6 groups |
| Populated migration, rollback, recovery clone | PASS; 17 projections and 105 relation/schema/role fingerprint coverage; repeat core tests pass |
| Storage media | PASS; four exact JPEGs, five exclusions |
| Privacy / legacy URL-orphan | 55/55 and 69/69 |
| Encrypted custody/offsite simulation | 40/40 PASS checkpoints |
| Durable deletion/retirement/reconciliation | 35/35 PASS checkpoints |
| Backup Python tests | 36/36 |
| Workspace JS/TS tests | 562/562 (441 member, 27 marketing, 94 shared) |
| Workspace lint/typecheck | 10/10 each |
| Member + marketing production-mode builds | 2/2, local placeholders |
| Native mobile export | FAIL, identical pre-existing unresolved @expo/metro-runtime import on #61 and candidate |
| Device/native build | Not run; mobile test runner discovered 0 tests |

Two encrypted rehearsal bootstrap attempts stopped because required local age executable path variables were omitted; explicitly passed the pinned local executable paths and reran each on new independent scratch DBs; both final retries passed. All test database processes stopped. Fixture relation counts unchanged where checked. Web build retains Edge Runtime process API and webpack cache warnings. Exact source integrity checked after testing: 560 unchanged Git-verified existing source/config/doc blobs, exactly two intended changed existing blobs, one new QA document. 50 historical QA screenshots are absent, not runtime inputs. No visual UI change.

## Integrated release gates and decision

| Gate | Current state | Before approval |
|---|---|---|
| Stack ancestry and local security suite | PASS | Keep #47–61 draft; re-run after any future changes. #50 intermediate failure not releasable, #51 integrated fix verified. |
| Web runtime dependency graph | Local comparison PASS, not certified | Fresh current advisory audit of exact target and deployment artifact. Resolve or individually disposition remaining build/tooling matches. |
| Shared/mobile native toolchain | NO-GO | Fix missing Expo runtime resolution and remaining critical/high matches with compatible supported SDK; native/device QA. Keep web-only scope distinct and mobile frozen from feature work. |
| Supabase hosted parity | NO-GO | Separate approved staging exposed-schema, managed trigger/ACL and real Auth checks; native baseline lacks managed trigger. |
| Privacy / administrator lifecycle | NO-GO | Johanna/privacy approval, member reconfirmation wording, targeted expiring owner grants with MFA, old-client compatibility, coordinated schema/web release. |
| Billing | NO-GO | Approved hosted test-mode signature configuration, canonical provider reconciliation, worker/scheduler/alert and DLQ recovery verification; no live payments. |
| Storage privacy and backup | NO-GO | Hosted legacy-capability revocation, orphan inventory, signing key/CDN/replica verification; independent key custody, encrypted work volume and offsite site; legal/professional retention review, durable external anchor, provider copy/version retirement and measured recovery targets. Native synthetic proof does not establish managed physical erasure, live recovery activation or revocation. |
| Customer acceptance and retention monitoring | Pending independent owner review | Johanna's feedback and previously authorized retention window (scheduled through 2027-01-04 09:00 Manila); no hosted monitoring read or change in this review. |
| Promotion/production | NO-GO | Obtain explicit owner authorization for hosted staging and separate production decision; no merge or release now. |

## Recommended order

1. Approve and review this draft as partial dependency remediation and integrated local evidence, not a full advisory clearance. Keep #46 independent; do not merge both overlapping patches without reconciling their ancestry.
2. In a separate authorized local dependency task, obtain trusted patched artifacts and resolve remaining build-tool findings. Treat native Expo/Metro SDK compatibility, missing peer/runtime, and remaining native/toolchain critical advisories as their own release gate. Run a fresh registry audit against the exact resulting lockfile; make any exception explicit and scoped rather than declaring all advisories resolved.
3. After customer feedback and monitoring review, request explicit staging-only approval for ordered hosted gates, then rerun integrated smoke/regression against the approved candidate. Keep production unchanged pending an explicit final GO.
