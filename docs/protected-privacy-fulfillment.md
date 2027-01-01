# Protected administrator privacy fulfillment and billing resolution

Status: local draft only; **not release approval**. Parent: PR #76 (b6f4cd1041fa21f6fd923e885410e2bfc0d9fee9).

## Authorization and scope

- The trusted database owner issues a case for a single distinct administrator, member, purpose and current queued request revision. No automatic grants, role expansion, public issuance API or default owner account. Maximum 24 hours, ten metadata inspections and one resolution. Owner revocation closes the grant; reauthorization after an expired/consumed request requires a new request revision. Owner must verify the approver identity and authority in the operational approval process before issuance.
- Admin inspection/resolution requires live approved TOTP MFA, current administrator role, live accounts and post-lock revalidation. Case metadata only, not health or export payload. Client-visible requests do not supply arbitrary resolution text or outcomes.
- Member delivery requires the matching reviewed request, unrevoked consumed case, live account and recent session creation (15 minutes). A maximum of three successful database response generations (not proof of network receipt), with expiring authorization, no persisted export or signed URL. POST-only same-origin web route, private/no-store attachment, explicit projection and member identity check.
- Explicit reviewed subset: tracking foundation and consent/review receipts, profile names/timezone, structured weight/body/water/check-in entries, billing summary. Excludes unreviewed legacy fields, free text, media, shared/third-party content, provider IDs, credentials, backup and audit records. Up to 5,000 structured legacy rows plus the existing 5,000 foundation limit, with a 4 MiB response cap. This is **not** full data access fulfillment.
- Billing resolution evaluates local subscription evidence only. No entitlement, subscription, charge, refund, provider or eligibility mutation; no claim of provider confirmation. Privacy support and eligibility review only record an outcome, not actual external support delivery or correction.
- Minimal private audit events retain pseudonymous identifiers, no payload, free text or financial identifier. Successful events are transactional; rejected transactions emit bounded SQLSTATE logs, not durable event inserts. Audit retention/access and reviewer provisioning require owner/privacy review.
- Legacy features remain quarantined; no dependency changes. Both new UI/API flows require local safety foundation configuration.

## Verified evidence

- Isolated PostgreSQL 15.20, cloned from the stopped synthetic PR #76 database, loopback only. Baseline 202 assertions; post-migration 247/247 (45 new) across four SQL suites. No live provider or hosted database access. Existing 455-line service-grant inventory identical; new test fixtures rolled back (zero residual rows in five checked relations). Local database stopped.
- Database coverage includes role/anonymous/service denial, MFA authorization, exact revision, revoke, one-time resolution, member-only export, field exclusions, fresh session, download cap, billing nonmutation and audit retention.
- Existing cached web dependencies used in a network-isolated overlay of the PR #73 candidate plus PRs #74–76 and this patch. 482/482 Node tests (7 new), TypeScript and ESLint clean. No dependency graph upload, package install, registry audit, deployment or live payment interaction.
- Existing PR #73 selected artifact verification still passes selection/build/archive/credential binding; releaseReady remains false. This is NOT a full build of the changed PR.
- No live browser/Auth gateway, new multi-session concurrency rehearsal, full database stack regression, complete export inventory, owner issuance UI, full independent build or live provider cancellation verification performed in this phase. These remain gates before release. The local SQL tests and unit tests do not establish regulatory compliance.

Staging/production, retention monitoring and prior draft PRs are not changed by this work. No deployment authorized.
