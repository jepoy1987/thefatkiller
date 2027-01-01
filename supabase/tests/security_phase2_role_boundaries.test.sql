-- Two-stage release contract: preserve original behavioral assertions on the
-- pre-lockdown database; prove the deliberately denied surface on the full
-- tracking-only privacy stack. Both stages are mandatory in the release gate.
select (to_regclass('private.optional_feature_current') is not null
 or exists(select 1 from pg_policy where polname='tfk_tracking_only_lockdown')) as tfk_current_contract \gset
\if :tfk_current_contract
\set locked_tables '{"public.coaching_privacy_settings","public.user_roles","public.user_subscriptions","public.water_logs","private.admin_case_grants","private.admin_mfa_approved_factors"}'
\set locked_functions '{"public.admin_assign_coach_client","public.admin_grant_coach_role","public.get_coach_client_summary","public.get_current_app_role","public.get_current_entitlements","public.get_report_context","public.reserve_progress_upload","public.save_coach_note","private.training_summary"}'
\set locked_calls '{"select public.admin_grant_coach_role(null::uuid)"}'
\ir contracts/legacy_tracking_lockdown.sql
\else
-- Synthetic fixtures only, inside a single rollback transaction.
-- Run only on a disposable local Supabase stack.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions,auth;
select no_plan();

insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data)
values
 ('fa2b0000-0000-4000-8000-000000000001','authenticated','authenticated','phase2-free@example.test','{}','{"role":"admin"}'),
 ('fa2b0000-0000-4000-8000-000000000002','authenticated','authenticated','phase2-premium@example.test','{}','{}'),
 ('fa2b0000-0000-4000-8000-000000000003','authenticated','authenticated','phase2-assigned@example.test','{}','{}'),
 ('fa2b0000-0000-4000-8000-000000000004','authenticated','authenticated','phase2-unassigned@example.test','{}','{}'),
 ('fa2b0000-0000-4000-8000-000000000005','authenticated','authenticated','phase2-admin@example.test','{}','{}');
update public.user_roles set role='coach' where user_id in
 ('fa2b0000-0000-4000-8000-000000000003','fa2b0000-0000-4000-8000-000000000004');
update public.user_roles set role='admin' where user_id='fa2b0000-0000-4000-8000-000000000005';
insert into public.user_subscriptions(user_id,plan_id,status,provider)
select f.id,p.id,'active','internal' from (values
 ('fa2b0000-0000-4000-8000-000000000002'::uuid,'premium'),
 ('fa2b0000-0000-4000-8000-000000000003'::uuid,'coach'),
 ('fa2b0000-0000-4000-8000-000000000004'::uuid,'coach'),
 ('fa2b0000-0000-4000-8000-000000000005'::uuid,'premium')) f(id,code)
 join public.plans p on p.code=f.code;
insert into public.coaching_privacy_settings(user_id,share_progress,share_nutrition,share_accountability,share_glp1_summary)
values ('fa2b0000-0000-4000-8000-000000000002',false,false,false,false)
on conflict(user_id) do update set share_progress=false,share_nutrition=false,share_accountability=false,share_glp1_summary=false;
insert into public.water_logs(user_id,amount_ml) values ('fa2b0000-0000-4000-8000-000000000002',250);

-- Synthetic MFA fixture: models the verified Auth session with an owner-approved factor.
insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values('00000000-0000-4000-8000-000000000001','fa2b0000-0000-4000-8000-000000000005','totp','verified',now(),now());
insert into auth.sessions(id,user_id,factor_id,aal,created_at,updated_at) values('00000000-0000-4000-8000-000000000002','fa2b0000-0000-4000-8000-000000000005','00000000-0000-4000-8000-000000000001','aal2',now(),now());
insert into auth.mfa_amr_claims(id,session_id,authentication_method,created_at,updated_at) values(gen_random_uuid(),'00000000-0000-4000-8000-000000000002','totp',now(),now());
insert into private.admin_mfa_approved_factors(factor_id,operator_id,approved_by) values('00000000-0000-4000-8000-000000000001','fa2b0000-0000-4000-8000-000000000005','fa2b0000-0000-4000-8000-000000000004');
insert into private.admin_case_grants(operator_id,target_id,approved_by,action,expires_at,coach_id) values ('fa2b0000-0000-4000-8000-000000000005','fa2b0000-0000-4000-8000-000000000002','fa2b0000-0000-4000-8000-000000000004','assign_coach',now()+interval '1 hour','fa2b0000-0000-4000-8000-000000000003');
set local role anon;
select set_config('request.jwt.claim.sub','',true);
select throws_ok($$select public.get_coach_client_summary('fa2b0000-0000-4000-8000-000000000002')$$,'42501',null,'anonymous summary denied');
select throws_ok($$select public.admin_grant_coach_role('fa2b0000-0000-4000-8000-000000000001')$$,'42501',null,'anonymous role mutation denied');
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub','fa2b0000-0000-4000-8000-000000000001',true);
select is(public.get_current_app_role()::text,'user','user-editable role metadata does not promote role');
select is((select plan_code::text from public.get_current_entitlements()),'free','Free fixture has no paid entitlement');
select throws_ok($$select public.admin_grant_coach_role('fa2b0000-0000-4000-8000-000000000001')$$,'42501',null,'Free cannot self-promote');
select throws_ok($$select public.get_report_context(null)$$,'42501',null,'Free cannot read advanced reports');
select is((select count(*)::int from public.water_logs where user_id='fa2b0000-0000-4000-8000-000000000002'),0,'Free cannot see other member logs');

select set_config('request.jwt.claim.sub','fa2b0000-0000-4000-8000-000000000002',true);
select is((select plan_code::text from public.get_current_entitlements()),'premium','Premium fixture has paid entitlement');
select is((select count(*)::int from public.water_logs where user_id='fa2b0000-0000-4000-8000-000000000002'),1,'Premium can see own fixture log');
select lives_ok($$select public.get_report_context(null)$$,'Premium own report allowed');
select throws_ok($$select public.get_report_context('fa2b0000-0000-4000-8000-000000000001')$$,'42501',null,'Premium cannot request another user report');
select throws_ok($$select private.training_summary('fa2b0000-0000-4000-8000-000000000001',false)$$,'42501',null,'private training helper rejects other member');
select throws_ok($$select public.reserve_progress_upload('fa2b0000-0000-4000-8000-000000000001/b0000000-0000-4000-8000-000000000001.jpg')$$,'22023',null,'cross-owner upload reservation denied');
select lives_ok($$select public.reserve_progress_upload('fa2b0000-0000-4000-8000-000000000002/a0000000-0000-4000-8000-000000000001.jpg')$$,'Owner can reserve own progress object');
select lives_ok($$insert into storage.objects(bucket_id,name) values('progress-photos','fa2b0000-0000-4000-8000-000000000002/a0000000-0000-4000-8000-000000000001.jpg')$$,'Owner can insert reserved synthetic storage metadata');
select is((select count(*)::int from storage.objects where bucket_id='progress-photos' and name='fa2b0000-0000-4000-8000-000000000002/a0000000-0000-4000-8000-000000000001.jpg'),1,'Owner can see own storage metadata');

-- Admin creates the relationship but may not author coaching records or
-- override the separate report authorization path.
select set_config('request.jwt.claim.sub','fa2b0000-0000-4000-8000-000000000005',true);
select set_config('request.jwt.claims',jsonb_build_object('sub','fa2b0000-0000-4000-8000-000000000005','aal','aal2','session_id','00000000-0000-4000-8000-000000000002','amr',jsonb_build_array(jsonb_build_object('method','totp','timestamp',floor(extract(epoch from now())))))::text,true);

select lives_ok($$select public.admin_assign_coach_client('fa2b0000-0000-4000-8000-000000000003','fa2b0000-0000-4000-8000-000000000002')$$,'Admin assigns relationship');
select throws_ok($$select public.save_coach_note('fa2b0000-0000-4000-8000-000000000002','Synthetic note',true)$$,'42501',null,'Admin cannot author coach note');
select throws_ok($$select public.get_report_context('fa2b0000-0000-4000-8000-000000000002')$$,'42501',null,'Admin cannot override report relationship check');

-- Record privacy behavior without requiring that broad administrator access
-- remain allowed: a future least-privilege change may deny the summary entirely.
-- The currently permitted support response must redact all opted-out sections.
select lives_ok($test$do $$
declare result jsonb;
begin
 begin
  result:=public.get_coach_client_summary('fa2b0000-0000-4000-8000-000000000002');
  if result is null or (
    result->'progress'='null'::jsonb and result->'nutrition'='null'::jsonb
    and result->'accountability'='null'::jsonb and result->'glp1_summary'='null'::jsonb
    and result->'goal'='null'::jsonb and result->'score_input'='null'::jsonb
  ) is not true then raise exception 'Admin support response failed privacy redaction'; end if;
 exception when insufficient_privilege then null;
 end;
end $$;$test$,'Admin summary either denied or redacts all opted-out sections');

select set_config('request.jwt.claim.sub','fa2b0000-0000-4000-8000-000000000003',true);
select is(public.get_coach_client_summary('fa2b0000-0000-4000-8000-000000000002')->>'client_id',
 'fa2b0000-0000-4000-8000-000000000002','Assigned coach can access bounded summary');
select ok((select (s->'progress'='null'::jsonb and s->'nutrition'='null'::jsonb
 and s->'accountability'='null'::jsonb and s->'glp1_summary'='null'::jsonb
 and s->'goal'='null'::jsonb and s->'score_input'='null'::jsonb) is true
 from (select public.get_coach_client_summary('fa2b0000-0000-4000-8000-000000000002') s) q),
 'Assigned coach summary respects every explicit opt-out');
select lives_ok($$select public.save_coach_note('fa2b0000-0000-4000-8000-000000000002','Synthetic assigned note',false)$$,'Assigned coach can author own note');
select is((select count(*)::int from public.water_logs where user_id='fa2b0000-0000-4000-8000-000000000002'),0,'Coach cannot directly read member raw logs');
select is((select count(*)::int from storage.objects where bucket_id='progress-photos' and name='fa2b0000-0000-4000-8000-000000000002/a0000000-0000-4000-8000-000000000001.jpg'),0,'Assigned coach cannot see private member storage metadata');
select set_config('request.jwt.claim.sub','fa2b0000-0000-4000-8000-000000000004',true);
select throws_ok($$select public.get_coach_client_summary('fa2b0000-0000-4000-8000-000000000002')$$,'42501',null,'Unassigned coach cannot read summary');
select throws_ok($$select private.training_summary('fa2b0000-0000-4000-8000-000000000002',true)$$,'42501',null,'Unassigned coach cannot bypass via private training helper');
select throws_ok($$select public.save_coach_note('fa2b0000-0000-4000-8000-000000000002','Synthetic unassigned note',false)$$,'42501',null,'Unassigned coach cannot author note');

select set_config('request.jwt.claim.sub','fa2b0000-0000-4000-8000-000000000002',true);
select lives_ok($$select public.request_account_deletion('DELETE MY ACCOUNT')$$,'Synthetic owner can request deletion');
select throws_ok($$insert into public.water_logs(user_id,amount_ml) values('fa2b0000-0000-4000-8000-000000000002',250)$$,'42501',null,'Pending deletion blocks stale-token direct write');
select throws_ok($$select public.reserve_progress_upload('fa2b0000-0000-4000-8000-000000000002/c0000000-0000-4000-8000-000000000001.jpg')$$,'42501',null,'Pending deletion blocks storage reservation');
select set_config('request.jwt.claim.sub','fa2b0000-0000-4000-8000-000000000003',true);
select throws_ok($$select public.save_coach_note('fa2b0000-0000-4000-8000-000000000002','Synthetic late note',false)$$,'42501',null,'Coach cannot write for pending-deletion member');
select set_config('request.jwt.claim.sub','fa2b0000-0000-4000-8000-000000000001',true);
select lives_ok($$insert into public.water_logs(user_id,amount_ml) values('fa2b0000-0000-4000-8000-000000000001',250)$$,'Unrelated member remains able to write');
reset role;
select * from finish();
rollback;

\endif
