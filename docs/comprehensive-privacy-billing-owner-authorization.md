# Comprehensive privacy data export, verified billing resolution and protected owner authorization

Draft/local-only implementation stacked on PR #77 (ea060ba73e73c28958000f25296345937d1dc54d). No merge or deployment authorized.

## Owner workflow

A trusted database owner must independently validate the owner identity and provision the private, expiring enrollment (maximum seven days). There are no seeds, automatic grants, client enrollment RPCs, account listings or role escalations. The owner-facing local page requires an active enrollment, approved recent TOTP MFA, and current administrator role. Issuance requires explicit confirmation, different owner/operator/member identities, a live administrator operator, an exact current member request revision, no active duplicate, and a 1/4/12/24-hour maximum grant capped by enrollment expiry. Prior PR #77 case controls remain authoritative for operator execution. The owner may revoke their own case; a trusted DB owner may revoke any case. Revoking enrollment prevents future owner operations; already-issued grants remain independently revocable and are bounded by the original enrollment expiry. Enrollment revocation procedures must explicitly revoke outstanding grants where appropriate. No new automatic access for existing administrators.

## Expanded member export

New POST-only same-origin local route calls a fixed member RPC, verifies user identity, validates the explicit nested field inventory, and serves private/no-store JSON. It uses the exact existing authorization, recent sign-in, shared maximum three successful database response generations, account locks, expiration, revocation, and audit, so switching between old and expanded exports does not reset limits. Errors roll back the database response counter where raised within the RPC. Browser/network failure after a committed response may still consume an attempt.

Thirty-two explicit sections (in addition to prior reviewed foundation):
- profile
- goals
- weight
- measurements
- water
- dailyCheckIns
- weeklyCheckIns
- habits
- habitCompletions
- foods
- foodLogs
- savedMeals
- savedMealItems
- medicationProfiles
- doseLogs
- symptomLogs
- exercises
- workoutTemplates
- workoutTemplateItems
- trainingPrograms
- trainingProgramWorkouts
- workoutSessions
- workoutExercises
- workoutSets
- reminderPreferences
- coachingChoices
- journeyProgress
- milestones
- progressPhotoInventory
- foodPhotoInventory
- weeklyInsightInventory
- subscriptionHistory

Every section uses direct owner predicates or parent joins scoped to the owning member, and explicitly listed columns. Member-authored notes and historical health/journal records are returned as records, not advice or new feature activation. Free-text entries may contain information about third parties supplied by the member; legal/privacy review is required before hosted release. Separate caps (5,000 additional structured rows and existing foundation caps) plus 4 MiB combined serialized response; exceeding a cap is an error rather than silent truncation. No durable export file or signed URL. Local readback only.

Not complete legal fulfillment: the media sections are database inventory metadata, not file bytes, storage listings or links. Shared conversations, coach-authored notes/goals/assignments, AI outputs/input snapshots, notification content, external billing identifiers, authentication credentials, provider records, audit/backup material and unreviewed fields remain excluded. There is no full media archive, legal third-party redaction process, large-volume paginated export or secure human delivery. Actual account export completeness needs an approved inventory and review of authentication-derived identity fields and those exclusions.

## Billing evidence

A protected operator can record a sandbox evidence snapshot only while resolving an exact billing/cancellation case. It requires a current eligible sandbox allowlist, completed binding with no active fence, no unreconciled pinned events, a matching receipt and completed recovery job, recorded within 15 minutes. It serializes on the prior account/case locks and rechecks after waits. No external provider lookup, payment action, refund, live cancellation, or entitlement/subscription mutation. The member sees only scoped historical test-mode status, cancellation flag, period end, and receipt/verification dates; neither raw provider IDs nor administrator identifiers. The prior local billing resolution remains distinct from sandbox evidence. A sandbox snapshot can become outdated and never confirms live cancellation.

## Local evidence and gates

- Stopped synthetic PR #77 database clone, PostgreSQL 15.20, random loopback port, cron inactive, no hosted access. Baseline 247 assertions; post-migration 298/298 (51 new). Includes owner enrollment/MFA separation, duplicate/stale revision and explicit confirmation rejection, scoped grant revocation, synthetic checkout and canonical reconciliation through existing functions, stale receipt non-consumption, denied/replayed case attempts, cross-member parent-child isolation, shared export delivery cap and scoped evidence. All fixtures rolled back; zero residual rows in the four checked tables; database stopped.
- 455-line existing service permissions inventory identical to PR #77. New RLS-enabled private tables and exact six invoker RPC wrappers; no legacy grants reopened.
- Network-isolated PR #73 artifact source overlay with patches #74–78 and cached dependencies: 488/488 web tests (6 new), TypeScript and lint passed. No package installation, dependency graph upload or external audit.
- PR #73 artifact verification is independent of the changed source; release readiness remains false. No independent fresh build, full browser/Auth/Storage gateway, new concurrent multi-session tests or full database stack re-run. No live provider calls, no hosted environment changes, no retention monitoring modifications. Keep prior drafts and this draft unmerged.
