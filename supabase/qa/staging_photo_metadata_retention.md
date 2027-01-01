# Temporary staging metadata retention rehearsal

**Staging only.** This is a narrowly scoped owner-maintenance rehearsal, not a production migration or a permanent Storage retention solution. Do not add the installer to `supabase/migrations`, copy the activation to production, grant access to app roles, or widen the scope. The installed private schema is `tfk_staging_photo_ops`. The approved synthetic Premium identity is stored privately in its config; no identity, secrets, credentials or analysis payload belong in this repository.

## Preconditions and safety
- Verify the intended TFH Staging project and postgres operator. Confirm the exact approved, confirmed and non-banned synthetic Premium test account with the owner. The staging installer is `staging_photo_metadata_retention_install.sql`.
- In a disposable/rollback-only transaction, install the schema and run `staging_photo_metadata_retention.test.sql` with the two verified synthetic IDs provided via session-local `tfk_test.premium` and `tfk_test.free`. Do not run this test against an active installed schedule. Test covers disabled guard, app-role denial, one eligible scrub, blocked image path/lease, future/foreign rows, idempotence, invalid actor and expiry. Roll back all fixtures and verify absence.
- No HTTP, pg_net, service-role credential, Storage object deletion or provider inference. Preserve expired tombstones. The sweep only clears expired, image-free, unconfirmed completed/failed metadata for the exact configured actor; limit 10 per run. Existing rows with Storage paths, leases or confirmed log IDs are never modified. A positive remaining/Storage backlog is an alert, not an instruction to delete.
- Scheduler failures, non-ok heartbeat, stale/missing heartbeat or telemetry unavailable, remaining or Storage backlog >0 require owner intervention. Never expose row data or log payloads. For Storage use separately approved, authenticated Storage API runner, with its own scope and authorization. The manual pilot runner remains disabled.

## Jan 1–4 bounded rehearsal
Owner authorized a temporary schedule only. Activation performed by postgres in TFH Staging after checking the empty synthetic backlog, installing the exact config with expiry `2027-01-04T01:00:00Z` (Jan 4 09:00 Manila), and verifying the initial sweep. The exact job `tfk-staging-photo-metadata-retention` initially ran once per minute; two actual scheduled executions succeeded, zero failures, three successful sweeps including the initial one, zero examined/cleared/remaining/Storage backlog. The exact job was then updated to `*/15 * * * *` with an explicit automatic unschedule guard at expiry; the sweep independently denies writes after expiry. The first 15-minute tick still requires observation. No other job was altered.

Read-only heartbeat (aggregate, no identity):
```sql
select (select count(*) from cron.job where jobname='tfk-staging-photo-metadata-retention' and active) as active_jobs,
  (select min(schedule) from cron.job where jobname='tfk-staging-photo-metadata-retention') as schedule,
  (select count(*) from tfk_staging_photo_ops.config
   where singleton and enabled and approved_until='2027-01-04T01:00:00Z') as approved_config,
  (select count(*) from cron.job_run_details d join cron.job j on j.jobid=d.jobid
   where j.jobname='tfk-staging-photo-metadata-retention' and d.status='failed'
     and d.start_time >= now()-interval '1 hour') as failures_last_hour,
  h.last_run_at,h.outcome,h.examined,h.cleared,h.remaining,h.storage_backlog,h.total_runs
from tfk_staging_photo_ops.health h where h.singleton;
```
Owner-only alert samples are configured hourly through Jan 4 09:00 Manila; alert delivery not yet observed. If job stops at the deadline, missing active job after expiry is expected; confirm stop and report actual sampled coverage. If the job remains active or is unhealthy before expiry, owner should disable only this exact job and investigate. No ongoing authority after the expiry. No claims of continuous monitoring or complete telemetry.

## Remaining launch gates
- Secure recurring Storage API cleanup including failure/retry/retention and alert delivery (not implemented by this database-only job). Managed HTTP queue access was not safe for a secret-bearing scheduler; do not route credentials through it.
- Independent provider/billing production readiness and review; no live billing or production enablement. Previous synthetic pilot tested exactly one call; this rehearsal makes none.
- End-to-end customer review, professional curriculum/claims and privacy approval, all role-specific final preview retests. Do not interpret local focused tests or read-only route rendering as full monorepo or real payment verification.
