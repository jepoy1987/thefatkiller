# Web-only release readiness and security gate review

Date: 2027-01-01 (Manila). Owner-directed, local-only review. **GO to review the isolated web candidate; NO-GO for commercial launch, staging promotion, merge or production release.** No app behavior, dependency, mobile feature, database migration, workflow or hosted configuration changes in this draft.

## Candidate and scope

Stacked on draft #63 at 1934a242594bc6eaf4d50ad0bb1c4261eef2d193, exact Git tree 43eeb54ab83a8592722092119e6cd80773dda7a6. Main remains e4d09b1187378b92263cf8b6fdc70ef1664fdab6. The pre-review candidate is 45 commits ahead of main, zero behind, 183 changed files and 11 additional migrations; includes inherited #43 development work and the entire security stack. It is **not** the currently approved staging candidate. PR #46 is separate and overlaps fixes already carried into #62; do not merge both blindly.

Only this QA document and two local verification scripts (scripts/web-release-smoke.mjs and scripts/web-release-trace-audit.mjs) are added. All 565 materialized existing blobs byte-identical to the previously Git-verified #63 baseline; 50 historical QA screenshots absent, not runtime inputs. No hosted systems, payments, monitoring, scheduled tasks, production data, protected refs or existing PR changes. Mobile features remain frozen.

## Web build boundary and dependency evidence

Exact Node 24.24.0 / pnpm 9.15.0; command: pnpm --filter '@tfk/web...' --filter '@tfk/website...' install --frozen-lockfile --offline --ignore-scripts. Nine workspace projects, 424 packages linked, zero downloads, no mobile importer installation. This is a local filtered install, not an assertion of the existing hosted build configuration. Both web builds pass with synthetic loopback configuration; existing Next Edge Runtime process API and cache warnings remain.

Owner-approved local archived advisory evidence only: 168 record IDs from Jan 1 as #62/#63. No fresh online advisory scan or dependency graph submission.

| Scope (unchanged lock vs #63) | Matching archived records | Interpretation |
|---|---:|---|
| Whole locked monorepo | 148 (2 critical, 80 high, 44 moderate, 22 low) | Not cleared; mobile/toolchain findings remain |
| Member web production dependency closure | 0 / 74 distinct snapshot nodes | No archived matches in that graph |
| Marketing web production dependency closure | 0 / 56 distinct snapshot nodes | No archived matches in that graph |
| Member web including build/tooling | 4 (3 high, 1 moderate) | brace-expansion 1.1.18 / parse5 7.3.0 remain |
| Marketing including build/tooling | 3 (2 high, 1 moderate) | shared brace-expansion 1.1.18 remains |
| Mobile including tooling | 147 (2 critical, 79 high, 44 moderate, 22 low) | tar 6.2.1 and shell-quote 1.10.0 critical matches; outside local filtered web install |

Fresh production-mode Next output file trace audit:

| Exact compiled artifact check | Member | Marketing |
|---|---:|---:|
| Next .nft.json trace files | 48 | 17 |
| Unique resolved traced files | 792 | 720 |
| Explicit named external packages | 15 | 15 |
| Missing files / paths outside checkout | 0 / 0 | 0 / 0 |
| Named Expo / React Native / Metro packages | 0 | 0 |
| Matching archived advisories in named traced packages | 0 | 0 |
| Public static/prerendered artifact files signature scanned | 83 | 49 |
| Files flagged by basic credential-pattern scan | 0 | 0 |

Explicit trace names include Next 15.5.31, React/React DOM 19.2.4, sharp 0.35.6 and platform helpers. This is file-trace evidence, not a complete deployed SBOM (bundled modules, system libraries, hosted build environment and current advisories not exhaustively represented). Basic signature scan found no suspected provider/API/private-key/service-role JWT patterns; not a comprehensive secret scanner. No risk acceptance merely because findings are build-time or in a different app. Require exact hosted build boundary, lock/CI isolation and separate decision on fresh advisory clearance for web tooling.

Reproduce after the two builds by running node scripts/web-release-trace-audit.mjs /private/local/original-audit.json /private/local/remediated-audit.json; and node scripts/web-release-smoke.mjs http://127.0.0.1:MEMBER_PORT http://127.0.0.1:MARKETING_PORT. Only run the smoke script against dedicated local production-mode servers with synthetic placeholder config, no service/provider credentials and no hosted destinations. No external redirects followed. Private archived reports stay outside Git.

## Executed local regression

- Filtered member/marketing/shared tests **562/562** (441 member, 27 marketing, 94 shared), lint/typecheck **9/9 each**, local Next production-mode builds **2/2**. Mobile tests/builds deliberately not run in this web-only audit.
- Fresh official PostgreSQL 15.20, Auth v2.200.0-r0, Storage v1.112.34-r0 loopback-only database, all 45 migrations + seed; **1,002/1,002 pgTAP** assertions in 38 files; messaging 3/3, admin/billing concurrency **20/20**, post-lock 8/8, native MFA 12/12 checkpoints, 47 bounded denial-log records. Synthetic provider reconciliation 16/16, signed HTTP-to-SQL 6/6, retry/DLQ 9/9, signed retry worker 6/6. Fixture counts unchanged where verified. Local DB stopped.
- Backup Python utility tests 36/36. Populated upgrade/rollback/DR and native storage deletion/encryption/legacy rehearsals passed on unchanged #63 source in preceding audit. Not rerun here; no executable source/dependency changes and no claim of hosted recovery or physical erase.

## Actual local production HTTP and SSR DOM checks

Anonymous-only member and marketing Next processes listening on 127.0.0.1, clean placeholder Supabase credentials, provider/worker secrets unset; local denial-only HTTP stub returned 401 (one observed request, invalid synthetic callback). No real gateway/PostgREST, hosted session, customer account, payment or worker invocation. Processes stopped afterward.

**54/54 HTTP check groups:**
- 10/10 marketing pages and 5/5 public member pages returned 200 with an H1.
- 27/27 protected routes, covering root, dashboard, coach, admin, training, insights, billing, settings, nutrition, progress and other member features, rejected anonymous access with login redirection (including Next streamed redirect where applicable).
- Both guided curriculum paths returned 404 outside exact approved preview, by design. Initial smoke assumed login redirection for these two; verified actual preview guard and corrected expectation to fail-closed 404.
- Missing reset/recovery/confirmation authorization and invalid synthetic confirmation denied; no external redirect/recovery marker. Private media invalid/synthetic ID returned empty 404 with private/no-store, nosniff, no-referrer, same-origin and restrictive CSP.
- No-secret worker POST returned 401, isolated preview cleanup unavailable 404, cross-origin photo analysis rejected 403 and same-origin anonymous analysis rejected 401. No cleanup/deletion/provider operations dispatched.
- PWA manifest standalone, start URL and scope /, all three local icon assets exist with image/png content.

**15/15 SSR DOM checks** (JSDOM, no scripts/resources loaded): document language, one H1, labeled visible form controls, unique IDs and image alt presence on 10 marketing/5 public member pages. Local Chromium binary missing; Playwright launch failed before navigation. No viewport, client hydration, browser console, physical device, accessibility technology, authenticated browser or visual QA performed. Auth/RLS tested separately on native isolated services, not a production-equivalent web gateway. Hosted staging and device QA still gates.

### HTTP header observations

Local marketing homepage publicly cacheable; login private/no-cache/no-store. Private media restrictive as above. General marketing/login HTTP responses lacked CSP, X-Content-Type-Options, X-Frame-Options, Referrer-Policy, Permissions-Policy and Strict-Transport-Security; exposed X-Powered-By: Next.js. Next config does not itself set general headers. This is local evidence, not measurement of hosted Vercel edge headers. HSTS assessed on HTTPS, not plain loopback HTTP. Before launch, review common header policy with approved staged HTTPS, frame-ancestors, CSP compatibility with auth/PWA/Next, appropriate referrer/permission policy, no sensitive caching and optional framework-header removal. Do not inject blanket CSP that breaks login/hydration.

## Prioritized web-only release decision matrix

| Gate | Status | Evidence / next action |
|---|---|---|
| Local web build/public/anonymous behavior | PASS | 2 builds, 54 HTTP + 15 SSR DOM checks |
| Integrated authorization/concurrency/privacy/billing sandbox | PASS | Fresh native DB suites; #51 fix retained |
| Web runtime advisory isolation | LOCAL PASS ONLY | Explicit trace and graph no archived matches; 4/3 web build-tool findings, no current clearance; prove hosted build filtered and validate actual artifact |
| Preview-only curriculum/content acceptance | **BLOCKER for Premium commercial offer** | Code allows curriculum only for exact approved preview/environment; /journeys and /journeys/lose return 404 locally. Do not remove guard until Johanna/professional approval and explicit release design. Check advertised Premium journeys against actual production scope. |
| Pricing/subscriptions/commercial billing | **BLOCKER for paid launch** | Marketing pricing says coming soon and member billing says online billing not connected. Synthetic provider reconciliation is not end-to-end checkout or pricing, cancellation, refund, tax or provider readiness. Review pricing/terms and verify sandbox checkout/entitlements before charging. |
| Hosted Auth/Supabase parity | NO-GO | Managed trigger/ACL and API schemas, member/coach/admin flows with MFA, expiring owner grants, reconfirmed sharing, old-client compatibility, auth redirects and coordinated schema/web rollout |
| Browser/PWA/security headers | NO-GO | Local browser missing. Verify supported desktop/mobile browsers including iPhone PWA resume/login, HTTPS headers/CSP, authenticated flows, cache isolation, accessibility |
| Deletion, retention, storage, DR | NO-GO | Deletion status says preview operator runs cleanup; confirm authorized worker, durable evidence, retention/professional review, legacy URL revocation/provider copies, independent key custody and recovery objectives |
| Johanna feedback and retention | Pending | Prior authorized retention window scheduled through Jan 4 09:00 Manila; not inspected or modified. Require explicit owner/customer acceptance and professional content review |
| Mobile app release | OUT OF SCOPE / NO-GO | Mobile feature freeze; critical findings/SDK separate. Prove web filter prevents whole-monorepo build exposure; no mobile build/store submission |
| Main/staging/production | NO-GO | No merge/deploy; 11 additional migrations vs main, reconcile ancestry/#46 overlap, verified rollback, operator authority. No claim existing staging includes draft stack. |

## Recommendation

1. Review draft as web-only local evidence; preserve existing staging and wait for Johanna's feedback and retention sign-off. Decide between limited non-commercial web MVP and paid Premium commercial launch; latter needs curriculum and billing blockers resolved.
2. With separate owner authorization, implement/test web security headers and runtime compatibility in isolation, address or review remaining web build-tool advisories and verify filtered build reproducibility. Keep mobile SDK upgrade independent.
3. Seek separate staging-only approval once scope is agreed; verify managed Supabase parity, Auth/PWA/role paths, curriculum/billing, privacy and operational controls with synthetic accounts/events and approved exact callbacks. Record rollback/recovery/provider evidence; no live payments unless separately approved.
4. Production requires explicit final approval after all relevant operational, security, commercial and professional gates. No merge/promotion of any draft now.
