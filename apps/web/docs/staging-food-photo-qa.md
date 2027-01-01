# Staging food-photo QA — owner maintenance, not production approval

The integrated draft adds a photo-only retention endpoint and two scoped
service-role RPCs. The existing global production cleanup route and functions
are unchanged. No scheduler, real provider calls, live charges or production
migration are authorized by this runbook.

## Isolation and credentials

1. Use only the approved integrated branch `owner/phase2-integrated-qa`
   and its authorized Vercel Preview. Confirm the deployment's exact commit,
   `VERCEL_ENV=preview`, `VERCEL_GIT_COMMIT_REF=owner/phase2-integrated-qa`
   and `NEXT_PUBLIC_SUPABASE_URL=https://nxppfepdgvevlmthzacc.supabase.co`.
   If supplied, server-only `SUPABASE_URL` must match. Do not use production.
2. Apply `20270101043259_staging_food_photo_scoped_cleanup.sql` to TFH
   Staging only if absent; verify its migration history first. It has already
   been applied to the authorized staging project. The two scoped RPCs
   require a confirmed synthetic Premium alias and service-role execution;
   they claim only the explicitly supplied owner and acknowledge only an
   exact live lease, row, owner and path. No ordinary role access.
3. Owner sets only this branch's Preview-only variables through secure
   Vercel settings. Reuse the existing staging service key; never copy or
   reveal it. The new dedicated OpenAI key must be active, not expired.

   | Key | Expected scope/value |
   | --- | --- |
   | SUPABASE_SERVICE_ROLE_KEY | Existing TFH Staging server-only key |
   | OPENAI_API_KEY | Dedicated Fat Killer staging secret |
   | AI_FOOD_MODEL | Owner-approved vision/structured-output model |
   | TFK_STAGING_FOOD_PHOTO_TEST_USER_ID | Exact confirmed synthetic Premium QA user UUID, copied privately from TFH Staging Auth |
   | TFK_STAGING_FOOD_PHOTO_CLEANUP_SECRET | Unique random secret, at least 32 characters, distinct from all other keys |
   | TFK_STAGING_FOOD_PHOTO_ENABLED | false until the gates below pass |
   | TFK_STAGING_FOOD_PHOTO_ANALYSIS_ID | One new canonical UUIDv4 for an approved bounded pilot |
   | TFK_STAGING_FOOD_PHOTO_PILOT_EXPIRES_AT | ISO timestamp at most 30 minutes in the future; runtime expires fail-closed |

   Do not commit secrets, test identities, passwords, share tokens or
   configuration values containing credentials to Git, logs, chat, or
   client-visible variables. No wildcard redirects, protection bypass,
   production env changes or other project access. The owner authorizes any
   required new Preview build.

## Verify before enabling

- With dependency installation already complete, run
  `node --test apps/web/tests/staging-food-photo.test.js apps/web/tests/food-photo-cleanup.test.js apps/web/tests/food-photo-isolated.test.js`.
  These are source/mock tests, not proof of provider or Storage execution.
- Run `supabase/qa/staging_food_photo_scoped_cleanup.test.sql` only against
  TFH Staging: privately substitute the authorized Premium and Free UUIDs,
  keep BEGIN/ROLLBACK, stop on a failed alias/grant assertion or preexisting
  eligible Premium queue, and verify no new records persisted. This fixture
  simulates acknowledgement; it does not create or delete real objects.
- Ensure the selected synthetic Premium account is the only actor allowed by
  the preview gate. Confirm unauthenticated and other synthetic roles cannot
  submit photos (including direct requests); keep the opt-in off initially.
- Use only the already-approved secure runner to POST to
  `/api/internal/staging-food-photo-cleanup` on the exact branch preview,
  passing the distinct bearer secret via a secure runtime credential.
  Do not call the global `/api/internal/food-photo-cleanup` endpoint, which
  also processes account deletions. Do not remove Vercel protection or invent
  new access links. No request-controlled owner, path or batch.
- Expect 404 for missing isolation/config, 401 for absent/wrong authorization
  when config qualifies, and count-only 200 for a successful empty run.
  A 503, nonzero failed count, foreign owner/path, or unexpected eligible row
  requires stopping and investigation. Never print row payloads or paths.
- Verify only a specifically approved synthetic expired fixture: bounded
  claim, owner and path match, actual object removal followed by matching
  acknowledgement, expired metadata cleared, empty repeat, and alert
  delivery. Existing expired data outside approved accounts is out of scope;
  leave it untouched and escalate aggregate backlog to the owner. No global
  cleanup or account deletion. No ordinary users' photos.
- Verify recurring scheduled execution and failure alert delivery over
  multiple observed intervals. Config presence, zero eligible QA rows and
  mocked deletion do not prove a functioning runner.

## Owner-approved provider pilot

Only after the preceding checks and runtime/owner approval, temporarily set
the opt-in true on the isolated Preview branch for a bounded synthetic pilot.
Use the designated non-admin Premium QA account and generated/synthetic
non-personal images; no real customers, medical information, private photos
or production requests. Confirm image validation, quotas/retries, bounded
provider errors and manual fallback. Confirm editable approximate results,
explicit save, actual image deletion and retention/expiry verification.
Do not treat output as dietary or clinical advice. Verify the other roles
remain denied. Disable the opt-in again after the pilot unless the owner
explicitly authorizes a further isolated test, and safely rotate pilot keys
when no longer needed.

The latest automated evidence and exact build SHA belong in PR #43.
Production rollout, global cleanup and actual commercial activation require
their own owner review and operational sign-off.

## Jan 1 verified manual runner and one-shot pilot guard

See `supabase/qa/manual-staging-photo-retention.md` for the actual synthetic
retention rehearsal. Scope is fixed to one authorized synthetic account and
fixture. The runner was disabled after successful deletion. A recurring
runner and alert delivery still must be verified before broader activation.

For an explicitly approved one-call pilot, use a fresh analysis ID, exact
Preview branch, confirmed synthetic Premium actor, and short deadline. The
server rejects all other IDs and all explicit preview retries; the existing
owner-locked non-retry claim deduplicates even concurrent requests. Do not
remove the pilot's expired tombstone while any enabled immutable deployment
may still be reachable. After the single submission (success or failure),
turn the flag off and rebuild the exact branch, verify disabled UI, and
expire/clear only that pilot record with the owner-approved manual runner.
Never retry a failed or interrupted provider request within this pilot.
The disabled key/ID/deadline are not public env values. Vercel settings only
affect newly built deployments; the fixed ID, no-retry rule, retained
tombstone and runtime deadline protect previously built pilot previews.
