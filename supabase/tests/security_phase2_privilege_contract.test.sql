-- Two-stage release contract: preserve original behavioral assertions on the
-- pre-lockdown database; prove the deliberately denied surface on the full
-- tracking-only privacy stack. Both stages are mandatory in the release gate.
select (to_regclass('private.optional_feature_current') is not null
 or exists(select 1 from pg_policy where polname='tfk_tracking_only_lockdown')) as tfk_current_contract \gset
\if :tfk_current_contract
\set locked_tables '{"public.profiles","public.user_roles"}'
\set locked_functions '{"public.account_storage_active","public.admin_assign_coach_client","public.admin_assign_internal_plan","public.admin_grant_coach_role","public.admin_mfa_ready","public.admin_support_lookup","public.confirm_food_photo","public.get_accountability_score_input","public.get_client_coaching_summary","public.get_coach_client_summary","public.get_coach_dashboard","public.get_current_app_role","public.get_or_create_conversation","public.get_report_context","public.get_report_data","public.get_weekly_insight_source","public.has_progress_reservation","public.mark_all_notifications_read","public.replay_safe_mutation","public.reserve_progress_upload","public.save_coach_goal","public.save_coach_note","public.save_coaching_privacy","public.send_message","public.set_coach_goal_status","public.set_notification_read","public.update_coach_goal","private.accountability_score_input","private.claim_report_read","private.reminder_features","private.report_context","private.report_period_data","private.reserve_storage","private.valid_food_photo_items","private.weekly_insight_source"}'
\set locked_calls '{"select public.admin_mfa_ready()"}'
\ir contracts/legacy_tracking_lockdown.sql
\else
-- Local disposable database only. Never run against hosted staging/production.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

-- Use effective privileges, including inherited and PUBLIC grants.
select is((select count(*)::int from pg_class c join pg_namespace n on n.oid=c.relnamespace
  where n.nspname='public' and c.relkind in ('r','p') and not c.relrowsecurity),
  0,'every public table has RLS enabled');
select is((select count(*)::int
  from pg_class c join pg_namespace n on n.oid=c.relnamespace
  cross join (values ('anon'),('authenticated')) r(role_name)
  where n.nspname in ('public','private') and c.relkind in ('r','p')
    and not exists(select 1 from pg_policy p where p.polrelid=c.oid)
    and (has_table_privilege(r.role_name,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
      or has_any_column_privilege(r.role_name,c.oid,'SELECT,INSERT,UPDATE,REFERENCES'))),
  0,'policy-free application tables have no effective client table or column grants');
select is((select count(*)::int from pg_roles
  where rolname in ('anon','authenticated') and (rolsuper or rolbypassrls)),
  0,'client roles cannot bypass RLS');
select ok(not has_schema_privilege('anon','private','USAGE')
  and not has_schema_privilege('anon','private','CREATE')
  and not has_schema_privilege('authenticated','private','CREATE')
  and not has_schema_privilege('anon','public','CREATE')
  and not has_schema_privilege('authenticated','public','CREATE'),
  'clients cannot create application schema objects or anonymously use private helpers');

-- Explicit reviewed signatures. Check both directions so an unexpected overload
-- or newly exposed definer RPC fails, rather than passing a name-only allowlist.
create temporary table phase2_reviewed_rpc(signature text primary key) on commit drop;
insert into phase2_reviewed_rpc values
 ('public.account_storage_active()'),
 ('public.admin_assign_coach_client(uuid,uuid)'),
 ('public.admin_grant_coach_role(uuid)'),
 ('public.admin_assign_internal_plan(uuid,text)'),
 ('public.admin_support_lookup(uuid,uuid)'),
 ('public.admin_mfa_ready()'),
 ('public.save_coaching_privacy(uuid,boolean,boolean,boolean,boolean)'),
 ('public.confirm_food_photo(uuid,jsonb,public.meal_type,timestamptz,text)'),
 ('public.get_accountability_score_input()'),
 ('public.get_client_coaching_summary()'),
 ('public.get_coach_client_summary(uuid)'),
 ('public.get_coach_dashboard()'),
 ('public.get_current_app_role()'),
 ('public.get_or_create_conversation(uuid)'),
 ('public.get_report_context(uuid)'),
 ('public.get_report_data(date,date,uuid)'),
 ('public.get_weekly_insight_source()'),
 ('public.has_progress_reservation(text)'),
 ('public.mark_all_notifications_read()'),
 ('public.replay_safe_mutation(text,text,jsonb)'),
 ('public.request_account_deletion(text)'),
 ('public.reserve_progress_upload(text)'),
 ('public.save_coach_goal(uuid,text,text,public.coach_goal_category,date,public.coach_goal_priority,boolean)'),
 ('public.save_coach_note(uuid,text,boolean)'),
 ('public.send_message(uuid,text)'),
 ('public.set_coach_goal_status(uuid,public.coach_goal_status)'),
 ('public.set_notification_read(uuid,boolean)'),
 ('public.update_coach_goal(uuid,text,text,public.coach_goal_category,date,public.coach_goal_priority,boolean)');

select ok(coalesce(p.prosecdef and has_function_privilege('authenticated',p.oid,'EXECUTE')
  and not has_function_privilege('anon',p.oid,'EXECUTE')
  and 'search_path=""'=any(p.proconfig)
  and not exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
    where a.grantee=0 and a.privilege_type='EXECUTE'),false),
  'reviewed RPC: '||r.signature)
from phase2_reviewed_rpc r left join pg_proc p on p.oid=to_regprocedure(r.signature)
order by r.signature;

-- The managed rls_auto_enable event trigger is intentionally excluded, but
-- only by exact identity and return type. Review any other privileged entry.
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 where n.nspname='public' and p.prosecdef
   and not (p.oid=coalesce(to_regprocedure('public.rls_auto_enable()')::oid,0)
     and p.prorettype='event_trigger'::regtype)
   and (has_function_privilege('anon',p.oid,'EXECUTE')
       or (has_function_privilege('authenticated',p.oid,'EXECUTE')
         and not exists(select 1 from phase2_reviewed_rpc r where to_regprocedure(r.signature)=p.oid)))),
  0,'no unexpected anonymous or authenticated public SECURITY DEFINER exposure');

-- These helpers accept arbitrary target identities or bypass wrapper-level
-- invariants. Their effective client EXECUTE permissions must stay denied.
with helpers(signature) as (values
 ('private.accountability_score_input(uuid,timestamptz)'),
 ('private.report_context(uuid)'),
 ('private.report_period_data(uuid,date,date,jsonb)'),
 ('private.weekly_insight_source(uuid,timestamptz)'),
 ('private.reminder_features(uuid,timestamptz)'),
 ('private.valid_food_photo_items(jsonb)'),
 ('private.reserve_storage(uuid,text,text)'),
 ('private.claim_report_read()'))
select ok(coalesce(not has_function_privilege('anon',to_regprocedure(signature),'EXECUTE')
  and not has_function_privilege('authenticated',to_regprocedure(signature),'EXECUTE'),false),
  'internal helper is not directly client executable: '||signature)
from helpers order by signature;

select is((select count(*)::int from storage.buckets
 where id in ('food-analysis','progress-photos') and not public),2,
 'both sensitive media buckets exist and are private');
select ok(exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
 where n.nspname='storage' and c.relname='objects' and c.relrowsecurity),
 'storage objects retain RLS');
select * from finish();
rollback;

\endif
