# Supabase security hardening — Phase 2 (owner review)

**Scope:** isolated draft stacked on PR #43 (integrated staging candidate). No migration, hosted database access, deployment, configuration change, retention job change, or customer data. All fixtures are synthetic and tests roll back. The independent tooling PR #46 is not a dependency.

## Prioritized findings and release gates

| Priority | Finding | Proposed action |
| --- | --- | --- |
| P1 | Admin support access: `private.can_coach_client(uuid)` gives admins a global override. Direct `get_coach_client_summary(uuid)` can read a target profile/consented summary even without an active relationship. Coaching notes/goals and relationship RLS also have an admin read override. | Owner and privacy reviewer decide the support access model. Prefer scoped, time-limited, audited support access rather than an unconditional override. Preserve coach/client rights; do not change behavior in this test-only PR. |
| P1 | Privileged RPC exposure and authorization regression risk | Add exact-signature allowlist for authenticated public SECURITY DEFINER RPCs, effective ACL checks (including column grants), internal helper boundaries and adversarial role tests. Existing per-feature tests remain mandatory. |
| P2 | Managed `public.rls_auto_enable()` event trigger has client EXECUTE grants in staging advisor. It returns `event_trigger`, not an ordinary callable RPC. | Confirm ownership/provider expectations, and prove revocation does not impair auto-RLS in a disposable database with the same managed event trigger. No migration until proven. Never disable/delete the trigger. |
| P2 | Hosted exposed-schema settings not verified | Checked-in local `supabase/config.toml` lists public and graphql_public, not private. Verify actual hosted Data API exposed schemas separately with explicit owner approval. No setting changes in this PR. |

The earlier staging catalog audit found 46 public tables with RLS, 24 authenticated application SECURITY DEFINER RPCs, and policy-free internal tables without client privileges. Counts may legitimately differ in a freshly migrated local stack due to hosted-only retention infrastructure. The test suite checks the invariant rather than imposing hosted object counts.

Privacy nuance: the coaching settings table defaults progress, nutrition and accountability to true when a settings row is created; GLP-1 summary defaults false. Missing settings are treated as no sharing by the summary. This PR tests explicit opt-outs and does not interpret default settings as affirmative consent. Review these defaults with the owner/privacy reviewer before launch. Admin report authorization is separately relationship-gated; admin summary redaction does not establish least privilege.

## Local verification (required before ready-for-review)

Use a clean disposable checkout of this branch, with a local Docker/Supabase CLI stack. Do not link a hosted project, use production credentials, or run the following commands with a remote target. Check CLI help for the installed version.

1. Start the local stack (`supabase start`); check CLI target and ensure the DB is local.
2. Apply repository migrations and seed to the disposable database only (`supabase db reset --local`, or the version's documented equivalent).
3. Run the complete database suite locally (`supabase test db`; verify the printed target is local). The two new suites are `security_phase2_privilege_contract.test.sql` and `security_phase2_role_boundaries.test.sql`.
4. Record actual pgTAP counts, failures, and CLI/server versions. Run existing training, messaging, nutrition, reports, lifecycle, storage, and retention tests as applicable to the local schema. No hosted scheduler or storage worker invocation.
5. For API-exposure review, inspect the local API schema list and validate that only intended schemas are exposed. The platform's hosted configuration may differ; hosted review is separate. Never expand private schema exposure to make tests pass.

### Optional local-only permission proof, NOT a migration

This is not a test of a hosted service. Only perform the following manually in a disposable local database with the provider's actual `ensure_rls` event trigger already present and equivalent to the reviewed environment. If absent, record **not verified**, stop, and do not create a fake trigger as evidence. Confirm the function owner and existing grants. Do not revoke on any hosted environment.

```sql
begin;
-- Preflight: require exactly the expected enabled ddl_command_end trigger
-- and event_trigger return type; stop/rollback if these conditions differ.
select e.evtname, e.evtevent, e.evtenabled, p.oid::regprocedure,
       p.prorettype::regtype, pg_get_userbyid(p.proowner), p.proacl
from pg_event_trigger e join pg_proc p on p.oid=e.evtfoid
where e.evtname='ensure_rls' and p.oid=to_regprocedure('public.rls_auto_enable()');

-- Baseline: an ordinary newly created public table must have RLS automatically.
create table public.phase2_local_probe_before(id integer);
select relrowsecurity from pg_class
where oid='public.phase2_local_probe_before'::regclass;
-- Only if preflight and baseline are correct, test the narrow permissions.
revoke execute on function public.rls_auto_enable() from public, anon, authenticated;
select has_function_privilege('anon','public.rls_auto_enable()','EXECUTE') as anon_exec,
       has_function_privilege('authenticated','public.rls_auto_enable()','EXECUTE') as auth_exec;
create table public.phase2_local_probe_after(id integer);
select relrowsecurity from pg_class
where oid='public.phase2_local_probe_after'::regclass;
select evtname, evtenabled from pg_event_trigger where evtname='ensure_rls';
rollback;
```

Expected: baseline and post-revocation probes both show RLS true, client grants false after revoke, trigger still enabled, and rollback restores initial privileges/removes both probe tables. Capture before/after evidence. Provider-managed function ownership/ACL restrictions or local incompatibility are blockers, not reasons to force permission changes. No generated migration included.

References: [Supabase database testing](https://supabase.com/docs/reference/cli/supabase-test), [Supabase database advisors](https://supabase.com/docs/guides/database/database-linter), [PostgreSQL event triggers](https://www.postgresql.org/docs/current/sql-createeventtrigger.html).

## Verification status

### 2027-01-01 — isolated local database regression: PASS

Tested PR #47's original head `29019dbbb4702495cfd43db4a979ef040d73232d` with a fixture-only correction in this follow-up. All 99 Supabase source blobs were verified against the original GitHub tree before the correction. No app migration, RPC, RLS policy, auth configuration, hosted credentials or worker/scheduler was altered.

- Supabase CLI 3.8.0 resolved pinned native artifacts: Supabase PostgreSQL 15.20.0.012-r0 (server 15.20), Auth v2.200.0-r0, Storage v1.112.34-r0. Both the archive and manifest SHA-256 values for each artifact matched the local CLI lock.
- Docker is unavailable and Unix-socket binding is denied in this workspace. Instead, initialized the official portable database bundle with its own platform scripts, ran the official Auth migration command and Storage prepare command against the disposable PostgreSQL instance, and connected only over password-protected loopback TCP. No HTTP services, external transports or scheduled workers were started.
- All **39** repository migrations and seed applied successfully. Used the bundle's real `pg_prove` 3.37, running all 32 SQL files sequentially.
- First execution: **850/854** assertions passed. Four failures in the new role-boundary suite resulted from the invalid synthetic filename `example.jpg`, which the production-equivalent storage RPC correctly rejects (SQLSTATE 22023). Updated the fixture to valid hexadecimal UUID filenames for owner, cross-owner and pending-deletion checks, without relaxing any database rule.
- Two fresh post-correction database executions: **32/32 test files, 854/854 assertions, PASS** each. The existing messaging concurrency script additionally passed **3/3** real two-session lock scenarios in each run, using a scratch copy with only its Docker psql transport replaced by loopback psql. The repository concurrency script is unchanged.
- Compared pre/post row counts for 58 relations total across public/private application tables, auth.users and storage.objects; no changes after pgTAP or concurrency. Local database was stopped after testing. This is a row-count check, not a content checksum.

Representative final output:

```
All tests successful.
Files=32, Tests=854
Result: PASS
PGTAP_EXIT=0
All application/auth/storage fixture row counts unchanged
Messaging concurrency: 3/3 two-session relationship-lock scenarios passed
All application/auth/storage fixture row counts unchanged after concurrency
Local database stopped
```

Managed trigger preflight: the official local database baseline has neither `public.rls_auto_enable()` nor `ensure_rls` (ABSENT / 0). The optional permission-revocation proof was **not run**; no substitute trigger was created. Hosted exposed-schema settings and owner/admin support privacy decision remain pending. Standalone HTTP/Edge worker, hosted scheduler and hosted-only QA scripts were not executed. No changes were made to staging, production, existing previews, retention monitoring or other PRs.

**GO for review of the local database regression evidence. NO-GO for merge/deploy or provider-managed permission changes** until the owner resolves the policy/hosted verification gates. The PR remains a draft.
