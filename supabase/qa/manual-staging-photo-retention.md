# Manual staging-only photo retention QA

Owner-maintenance tool for TFH Staging only. Do not deploy to production. The
function refuses an unexpected project URL or Edge deployment marker, requires
gateway JWT verification and an independent 64-hex secret, and is disabled by
default. It requires an explicitly approved synthetic Premium owner and an
exact fixture ID; a count-only preflight refuses a conflicting queue and the
worker uses the existing scoped service-role claim/completion RPCs with
limit one, validated lease/path and exact fixture check.

Run dependency-free mock tests:
```sh
node --experimental-strip-types --test supabase/functions/tfk-staging-photo-retention/runner.test.mjs
```

Configure in TFH Staging Edge secrets only, never in the repository:
`TFK_STAGING_PHOTO_RUNNER_ENABLED=false`, `TFK_STAGING_PHOTO_RUNNER_USER_ID`,
`TFK_STAGING_PHOTO_RUNNER_FIXTURE_ID`, `TFK_STAGING_PHOTO_RUNNER_SECRET`.
Use a fresh distinct cryptographic secret for each approved rehearsal if the
previous value is no longer available. Do not reveal any existing key.
Deployment must set verify_jwt=true; do not turn it off to make invocation work.

For a separately approved disposable fixture, verify the exact synthetic
identity, zero pre-existing eligible rows, private bucket, unique analysis
ID, and exact generated JPEG path. Provision using authorized Storage API,
never metadata-only SQL insertion of a Storage object. Confirm one fixture
record and one actual object, then temporarily enable the runner and POST
with valid TFH Staging JWT and the independent `x-tfk-cleanup-secret`.
No request-controlled ID or path is accepted. Expect 401 for JWT without the
secret, 200 with zero counts for an empty queue, and 200 with
examined=1/cleared=1/failed=0 for the approved fixture. Verify actual object
absence and expired result/provider/model/error/lease metadata independently.
Replay must return zero. Retain a pilot tombstone when it enforces one-shot
deduplication; a disposable retention-only test tombstone may be removed
only with explicit approval. Disable the runner again, verify authorized
requests return 404, clear credential fields, and record count-only evidence.

Jan 1, 2027 rehearsal: one generated 1,616-byte JPEG and one expired synthetic
analysis created; actual cleanup 1/1/0, replay 0/0/0, post-cleanup object and
row metadata verified; disposable tombstone removed; final count zero rows
and objects. Temporary upload operation removed from deployment. Final
runtime disabled and verified; no production, AI provider call, or cron job
during this rehearsal. Source matches retention-only deployed version.
Recurring scheduler and alert delivery are not proven. Managed pg_net
privileges need review before storing credentials in its queue; use an
owner-approved alternative secure runner or Supabase support remediation.
