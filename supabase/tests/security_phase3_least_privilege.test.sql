-- Two-stage release contract: preserve original behavioral assertions on the
-- pre-lockdown database; prove the deliberately denied surface on the full
-- tracking-only privacy stack. Both stages are mandatory in the release gate.
select (to_regclass('private.optional_feature_current') is not null
 or exists(select 1 from pg_policy where polname='tfk_tracking_only_lockdown')) as tfk_current_contract \gset
\if :tfk_current_contract
\set locked_tables '{"public.coach_client_relationships","public.coach_goals","public.coach_notes","public.coaching_privacy_settings","public.user_roles","public.user_subscriptions","private.admin_case_audit","private.admin_case_grants","private.admin_operations_config"}'
\set locked_functions '{"public.admin_assign_coach_client","public.admin_assign_internal_plan","public.admin_grant_coach_role","public.admin_support_lookup","public.get_coach_client_summary","public.get_coach_dashboard","public.get_report_context","public.save_coaching_privacy"}'
\set locked_calls '{"select public.admin_assign_internal_plan(null::uuid,null::text)"}'
\ir contracts/legacy_tracking_lockdown.sql
\else
begin;
create extension if not exists pgtap;
set local search_path=public,extensions,auth;
select no_plan();
insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data) values ('fa3b0000-0000-4000-8000-000000000001','authenticated','authenticated','admin-phase3@example.test','{}','{}'),('fa3b0000-0000-4000-8000-000000000002','authenticated','authenticated','member-phase3@example.test','{}','{}'),('fa3b0000-0000-4000-8000-000000000003','authenticated','authenticated','coach-phase3@example.test','{}','{}'),('fa3b0000-0000-4000-8000-000000000004','authenticated','authenticated','other-phase3@example.test','{}','{}'),('fa3b0000-0000-4000-8000-000000000005','authenticated','authenticated','approver-phase3@example.test','{}','{}'),('fa3b0000-0000-4000-8000-000000000006','authenticated','authenticated','stripe-phase3@example.test','{}','{}'),('fa3b0000-0000-4000-8000-000000000007','authenticated','authenticated','free-phase3@example.test','{}','{}');
update public.user_roles set role='admin' where user_id='fa3b0000-0000-4000-8000-000000000001'; update public.user_roles set role='coach' where user_id in ('fa3b0000-0000-4000-8000-000000000003','fa3b0000-0000-4000-8000-000000000004','fa3b0000-0000-4000-8000-000000000007');
insert into public.user_subscriptions(user_id,plan_id,status,provider) select u.id,p.id,'active','internal' from (values('fa3b0000-0000-4000-8000-000000000003'::uuid),('fa3b0000-0000-4000-8000-000000000004'::uuid))u(id) cross join public.plans p where p.code='coach';
insert into public.user_subscriptions(user_id,plan_id,status,provider) select 'fa3b0000-0000-4000-8000-000000000006',id,'active','stripe' from public.plans where code='premium';
insert into public.coach_client_relationships(id,coach_user_id,client_user_id,status) values('fa3c0000-0000-4000-8000-000000000001','fa3b0000-0000-4000-8000-000000000003','fa3b0000-0000-4000-8000-000000000002','active'),('fa3c0000-0000-4000-8000-000000000002','fa3b0000-0000-4000-8000-000000000004','fa3b0000-0000-4000-8000-000000000002','active');
insert into public.coaching_privacy_settings(user_id,share_progress,share_nutrition,share_accountability,share_glp1_summary) values('fa3b0000-0000-4000-8000-000000000002',true,true,true,true),('fa3b0000-0000-4000-8000-000000000006',false,false,false,false);
insert into public.coach_goals(coach_user_id,client_user_id,relationship_id,title,category) values('fa3b0000-0000-4000-8000-000000000003','fa3b0000-0000-4000-8000-000000000002','fa3c0000-0000-4000-8000-000000000001','Synthetic goal','custom');
insert into public.coach_notes(coach_user_id,client_user_id,relationship_id,note,client_visible) values('fa3b0000-0000-4000-8000-000000000003','fa3b0000-0000-4000-8000-000000000002','fa3c0000-0000-4000-8000-000000000001','Synthetic private note',false),('fa3b0000-0000-4000-8000-000000000003','fa3b0000-0000-4000-8000-000000000002','fa3c0000-0000-4000-8000-000000000001','Synthetic shared note',true);
-- Synthetic MFA fixture: models the verified Auth session with an owner-approved factor.
insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values('00000000-0000-4000-8000-000000000001','fa3b0000-0000-4000-8000-000000000001','totp','verified',now(),now());
insert into auth.sessions(id,user_id,factor_id,aal,created_at,updated_at) values('00000000-0000-4000-8000-000000000002','fa3b0000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000001','aal2',now(),now());
insert into auth.mfa_amr_claims(id,session_id,authentication_method,created_at,updated_at) values(gen_random_uuid(),'00000000-0000-4000-8000-000000000002','totp',now(),now());
insert into private.admin_mfa_approved_factors(factor_id,operator_id,approved_by) values('00000000-0000-4000-8000-000000000001','fa3b0000-0000-4000-8000-000000000001','fa3b0000-0000-4000-8000-000000000005');
insert into private.admin_case_grants(id,operator_id,target_id,approved_by,action,expires_at) values('fa3d0000-0000-4000-8000-000000000001','fa3b0000-0000-4000-8000-000000000001','fa3b0000-0000-4000-8000-000000000002','fa3b0000-0000-4000-8000-000000000005','support_lookup',now()+interval '1 hour');
insert into private.admin_case_grants(id,operator_id,target_id,approved_by,action,created_at,expires_at) values('fa3d0000-0000-4000-8000-000000000002','fa3b0000-0000-4000-8000-000000000001','fa3b0000-0000-4000-8000-000000000006','fa3b0000-0000-4000-8000-000000000005','support_lookup',now()-interval '2 hours',now()-interval '1 hour');
insert into private.admin_case_grants(id,operator_id,target_id,approved_by,action,expires_at,revoked_at) values('fa3d0000-0000-4000-8000-000000000003','fa3b0000-0000-4000-8000-000000000001','fa3b0000-0000-4000-8000-000000000002','fa3b0000-0000-4000-8000-000000000005','support_lookup',now()+interval '1 hour',now());
insert into private.admin_case_grants(id,operator_id,target_id,approved_by,action,expires_at,plan_code,membership_end) values('fa3d0000-0000-4000-8000-000000000004','fa3b0000-0000-4000-8000-000000000001','fa3b0000-0000-4000-8000-000000000006','fa3b0000-0000-4000-8000-000000000005','grant_internal_plan',now()+interval '1 hour','coach',now()+interval '7 days');
set local role authenticated;
select set_config('request.jwt.claim.sub','fa3b0000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims',jsonb_build_object('sub','fa3b0000-0000-4000-8000-000000000001','aal','aal2','session_id','00000000-0000-4000-8000-000000000002','amr',jsonb_build_array(jsonb_build_object('method','totp','timestamp',floor(extract(epoch from now())))))::text,true);

select throws_ok($$ select public.get_coach_client_summary('fa3b0000-0000-4000-8000-000000000002') $$,'42501',null,'Admin cannot see arbitrary sensitive summary');
select throws_ok($$ select * from public.get_coach_dashboard() $$,'42501',null,'Admin cannot aggregate coach dashboard');
select ok((select count(*)=0 from public.coach_notes) is true,'Admin cannot see private or shared coaching notes');
select ok((select count(*)=0 from public.coach_goals) is true,'Admin cannot see coaching goals');
select ok((select count(*)=0 from public.coach_client_relationships) is true,'Admin cannot enumerate relationships');
select ok((select count(*)=0 from public.user_subscriptions) is true,'Admin cannot enumerate subscriptions');
select throws_ok($$ update public.user_subscriptions set status='expired' where user_id='fa3b0000-0000-4000-8000-000000000006' $$,'42501',null,'Admin cannot modify provider row');
select throws_ok($$ insert into public.user_subscriptions(user_id,plan_id,status,provider) select 'fa3b0000-0000-4000-8000-000000000002',id,'active','stripe' from public.plans where code='premium' $$,'42501',null,'Admin cannot forge Stripe row');
select throws_ok($$ select public.admin_assign_internal_plan('fa3b0000-0000-4000-8000-000000000006','coach') $$,'42501',null,'Internal plan disabled by default');
select throws_ok($$ select public.admin_grant_coach_role('fa3b0000-0000-4000-8000-000000000002') $$,'42501',null,'Admin cannot grant role without case');
select throws_ok($$ select public.admin_assign_coach_client('fa3b0000-0000-4000-8000-000000000007','fa3b0000-0000-4000-8000-000000000002') $$,'42501',null,'Admin cannot assign coach without scoped case');
select throws_ok($$ select public.admin_support_lookup('fa3b0000-0000-4000-8000-000000000006','fa3d0000-0000-4000-8000-000000000001') $$,'42501',null,'Case cannot be used for another target');
select throws_ok($$ select public.admin_support_lookup('fa3b0000-0000-4000-8000-000000000006','fa3d0000-0000-4000-8000-000000000002') $$,'42501',null,'Expired case denied');
select throws_ok($$ select public.admin_support_lookup('fa3b0000-0000-4000-8000-000000000002','fa3d0000-0000-4000-8000-000000000003') $$,'42501',null,'Revoked case denied');
select throws_ok($$ select public.admin_support_lookup('fa3b0000-0000-4000-8000-000000000002',null) $$,'42501',null,'Null case denied');
select throws_ok($$ select * from private.admin_case_grants $$,'42501',null,'Admin cannot read grants');
select throws_ok($$ select * from private.admin_case_audit $$,'42501',null,'Admin cannot read audit');
select throws_ok($$ update private.admin_operations_config set internal_grants_enabled=true $$,'42501',null,'Admin cannot enable internal billing');
select ok((select public.admin_support_lookup('fa3b0000-0000-4000-8000-000000000002','fa3d0000-0000-4000-8000-000000000001') = jsonb_build_object('member_id','fa3b0000-0000-4000-8000-000000000002'::uuid,'plan_code',null,'subscription_status',null)) is true,'Support projection is strictly minimal');
reset role;
select ok((select count(*)=1 from private.admin_case_audit where case_id='fa3d0000-0000-4000-8000-000000000001') is true,'Only successful scoped operation audited');
set local role authenticated;
select set_config('request.jwt.claim.sub','fa3b0000-0000-4000-8000-000000000003',true);
select ok((select public.get_coach_client_summary('fa3b0000-0000-4000-8000-000000000002')->'nutrition'='null'::jsonb) is true,'Legacy true flags do not establish consent');
select ok((select public.get_coach_client_summary('fa3b0000-0000-4000-8000-000000000002')->'glp1_summary'='null'::jsonb) is true,'Legacy medical flag does not establish consent');
select ok((select public.get_report_context('fa3b0000-0000-4000-8000-000000000002')->>'progress'='false') is true,'Report also fails closed');
select throws_ok($$ select public.save_coaching_privacy('fa3c0000-0000-4000-8000-000000000001',true,true,true,true) $$,'42501',null,'Coach cannot self-confirm client consent');
set local role authenticated;
select set_config('request.jwt.claim.sub','fa3b0000-0000-4000-8000-000000000002',true);
select ok((select share_progress and share_nutrition and share_accountability and share_glp1_summary from public.coaching_privacy_settings) is true,'Stored legacy choices preserved');
select throws_ok($$ update public.coaching_privacy_settings set share_glp1_details=true $$,'42501',null,'Direct privacy mutation revoked');
select lives_ok($$ select public.save_coaching_privacy('fa3c0000-0000-4000-8000-000000000001',true,false,true,false) $$,'Member explicitly confirms selected categories');
select ok((select count(*)=1 from public.coach_notes) is true,'Member sees only own visible history');
set local role authenticated;
select set_config('request.jwt.claim.sub','fa3b0000-0000-4000-8000-000000000003',true);
select ok((select public.get_coach_client_summary('fa3b0000-0000-4000-8000-000000000002')->'progress'<>'null'::jsonb) is true,'Confirmed coach sees enabled progress');
select ok((select public.get_coach_client_summary('fa3b0000-0000-4000-8000-000000000002')->'nutrition'='null'::jsonb) is true,'Opted out nutrition withheld');
select ok((select public.get_coach_client_summary('fa3b0000-0000-4000-8000-000000000002')->'score_input'='null'::jsonb) is true,'Score cannot bypass withheld category');
set local role authenticated;
select set_config('request.jwt.claim.sub','fa3b0000-0000-4000-8000-000000000004',true);
select ok((select public.get_coach_client_summary('fa3b0000-0000-4000-8000-000000000002')->'progress'='null'::jsonb) is true,'Other active coach cannot inherit confirmation');
set local role authenticated;
select set_config('request.jwt.claim.sub','fa3b0000-0000-4000-8000-000000000007',true);
select throws_ok($$ select public.get_coach_client_summary('fa3b0000-0000-4000-8000-000000000002') $$,'42501',null,'Coach lacking entitlement cannot access summary');
reset role;
update public.coach_client_relationships set status='paused' where id='fa3c0000-0000-4000-8000-000000000001';
set local role authenticated;
select set_config('request.jwt.claim.sub','fa3b0000-0000-4000-8000-000000000003',true);
select throws_ok($$ select public.get_coach_client_summary('fa3b0000-0000-4000-8000-000000000002') $$,'42501',null,'Paused coach denied summary');
select ok((select count(*)=0 from public.coach_notes) is true,'Paused coach cannot read historical notes');
reset role;
update public.coach_client_relationships set status='active' where id='fa3c0000-0000-4000-8000-000000000001';
set local role authenticated;
select set_config('request.jwt.claim.sub','fa3b0000-0000-4000-8000-000000000003',true);
select ok((select public.get_coach_client_summary('fa3b0000-0000-4000-8000-000000000002')->'progress'='null'::jsonb) is true,'Reactivated relationship requires fresh confirmation');
set local role authenticated;
select set_config('request.jwt.claim.sub','fa3b0000-0000-4000-8000-000000000002',true);
select lives_ok($$ select public.save_coaching_privacy('fa3c0000-0000-4000-8000-000000000001',true,true,true,true) $$,'Member can reconfirm');
select lives_ok($$ select public.request_account_deletion('DELETE MY ACCOUNT') $$,'Member requests deletion');
set local role authenticated;
select set_config('request.jwt.claim.sub','fa3b0000-0000-4000-8000-000000000003',true);
select throws_ok($$ select public.get_coach_client_summary('fa3b0000-0000-4000-8000-000000000002') $$,'42501',null,'Pending deletion denies coach summary');
select throws_ok($$ select public.get_report_context('fa3b0000-0000-4000-8000-000000000002') $$,'42501',null,'Pending deletion denies coach report');
set local role authenticated;
select set_config('request.jwt.claim.sub','fa3b0000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims',jsonb_build_object('sub','fa3b0000-0000-4000-8000-000000000001','aal','aal2','session_id','00000000-0000-4000-8000-000000000002','amr',jsonb_build_array(jsonb_build_object('method','totp','timestamp',floor(extract(epoch from now())))))::text,true);

select throws_ok($$ select public.admin_support_lookup('fa3b0000-0000-4000-8000-000000000002','fa3d0000-0000-4000-8000-000000000001') $$,'42501',null,'Pending deletion denies normal support lookup');
reset role;
update private.admin_operations_config set internal_grants_enabled=true;
set local role authenticated;
select set_config('request.jwt.claim.sub','fa3b0000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims',jsonb_build_object('sub','fa3b0000-0000-4000-8000-000000000001','aal','aal2','session_id','00000000-0000-4000-8000-000000000002','amr',jsonb_build_array(jsonb_build_object('method','totp','timestamp',floor(extract(epoch from now())))))::text,true);

select throws_ok($$ select public.admin_assign_internal_plan('fa3b0000-0000-4000-8000-000000000006','premium') $$,'42501',null,'Case cannot authorize different plan');
select throws_ok($$ select public.admin_assign_internal_plan('fa3b0000-0000-4000-8000-000000000006','coach') $$,'42501',null,'Scoped internal grant cannot replace Stripe');
reset role;
select ok((select status='active' and provider='stripe' from public.user_subscriptions where user_id='fa3b0000-0000-4000-8000-000000000006') is true,'Provider state unchanged');
select ok((select uses=0 from private.admin_case_grants where id='fa3d0000-0000-4000-8000-000000000004') is true,'Failed mutation does not consume grant');
select ok((select count(*)=0 from private.admin_case_audit where case_id='fa3d0000-0000-4000-8000-000000000004') is true,'Failed mutation does not create success audit');
select * from finish();
rollback;

\endif
