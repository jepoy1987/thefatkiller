# Tracking-only onboarding and adult eligibility foundation

Draft, local rehearsal only; based on the selected PR #73 candidate. This is not release admission or authorization to change hosted databases.

## Approved product direction

- Adults 18+ only; unknown or underage declarations are restricted.
- Tracking-only is a goal-free starting experience. The prototype records a single optional daily check-in marker, not weight, scores, targets, health measurements or free text.
- Separate affirmative choices for exact terms, privacy notice acknowledgement, and tracking processing. No preselected checkbox or automatic grant. The processing choice is reversible; withdrawal blocks further foundation recording.
- Optional AI, medication journaling, weight, targets, scoring and sensitive coaching sharing are not part of this experience. No existing feature permission is granted by this foundation.
- Existing members are not automatically enrolled or treated as having accepted a new policy.

## Local-only operation and data boundary

The additive migration creates five private tables, RLS, explicit grants and six authenticated RPCs. No approved policy document or current pointer is seeded. Member state is derived from a live session and account, and all foundation operations take the existing account advisory lock and validate after waiting. The policy pointer is share-locked for the transaction. Immutable versioned text is bound to a digest; stale submissions fail closed. Receipts distinguish terms acceptance, notice acknowledgement, processing grant and withdrawal. Daily marker writes are idempotent. Birth date is not stored in the foundation tables. Auth identity deletion cascades these records; reviewed backup retention and deletion/export reconciliation still need to be extended to these tables.

The dedicated route is `/safety/setup`. The legacy onboarding page redirects there only when the explicit local flag `TFK_LOCAL_SAFETY_FOUNDATION=true` is set, the configured Supabase URL is HTTP loopback with an explicit port, and Vercel environment markers are absent. Do not set the flag in hosted environments. Local tests use synthetic policy documents only and roll them back; no approved text is included. Do not use the test fixture on a hosted database.

## Release blockers (not addressed by this draft)

- This is a self-declared eligibility foundation, not identity or age verification. UTC date, conservative leap-day rule and restricted repeat declarations are local design choices subject to jurisdictional and professional review. A reviewed correction/age-up/appeal flow is required.
- Legal and professional review must approve exact policy text, legal basis, version governance, consent/notice distinctions, revocation UX, privacy request and deletion/export access, logging minimization and backup retention. Do not record raw birth dates in telemetry or request logs.
- Legacy dashboard, account, APIs, mobile, scoring, health features and existing eligibility/entitlement paths are unchanged. A full server-side release gate across existing routes, RPCs, storage and background jobs is required before rollout. No claim is made that the existing deployed app has adults-only enforcement.
- No activation RPC or owner publishing/recovery workflow is supplied. Release must remain blocked until those controls and optional feature opt-in enforcement are independently approved and tested.
- No hosted smoke test or end-to-end browser run of the local Supabase HTTP/Auth gateway in this draft. Database tests exercised the official native Supabase PostgreSQL runtime and Auth/Storage schemas with synthetic JWT claims; web tests exercised parser, guard and source contracts.

## Validation

- 458 web tests, including 5 new tests; TypeScript and ESLint pass.
- New SQL fixture: 68 pgTAP assertions; existing SQL regression: 1,002 assertions in 38 files. All passed on an isolated copy of the earlier synthetic local Supabase 15.20 database with zero Auth users at start and finish. New policy/state/receipt/check-in counts return to zero.
- No dependency changes, installs, dependency graph upload, hosted migrations, deployment, or changes to existing draft branches.
