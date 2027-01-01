-- Two-stage release contract: preserve original behavioral assertions on the
-- pre-lockdown database; prove the deliberately denied surface on the full
-- tracking-only privacy stack. Both stages are mandatory in the release gate.
select (to_regclass('private.optional_feature_current') is not null
 or exists(select 1 from pg_policy where polname='tfk_tracking_only_lockdown')) as tfk_current_contract \gset
\if :tfk_current_contract
\set locked_tables '{"public.user_roles","private.admin_case_audit","private.admin_case_grants","private.admin_mfa_approved_factors"}'
\set locked_functions '{"public.admin_assign_coach_client","public.admin_assign_internal_plan","public.admin_grant_coach_role","public.admin_mfa_ready","public.admin_support_lookup","private.admin_support_lookup","private.log_admin_operation_failure"}'
\set locked_calls '{"select public.admin_support_lookup(null::uuid,null::uuid)"}'
\ir contracts/legacy_tracking_lockdown.sql
\else
-- Disposable local fixture only. Never run against hosted data.
begin;
create extension if not exists pgtap;
set local search_path=public,extensions,auth;
select no_plan();
insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data) values ('fa4b0000-0000-4000-8000-000000000001','authenticated','authenticated','admin-phase4@example.test','{}','{}'),('fa4b0000-0000-4000-8000-000000000002','authenticated','authenticated','member-phase4@example.test','{}','{}'),('fa4b0000-0000-4000-8000-000000000003','authenticated','authenticated','approver-phase4@example.test','{}','{}');
update public.user_roles set role='admin' where user_id='fa4b0000-0000-4000-8000-000000000001';
insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values('fa4c0000-0000-4000-8000-000000000001','fa4b0000-0000-4000-8000-000000000001','totp','verified',now(),now());
insert into auth.sessions(id,user_id,factor_id,aal,created_at,updated_at) values('fa4c0000-0000-4000-8000-000000000002','fa4b0000-0000-4000-8000-000000000001','fa4c0000-0000-4000-8000-000000000001','aal2',now(),now());
insert into auth.mfa_amr_claims(id,session_id,authentication_method,created_at,updated_at) values(gen_random_uuid(),'fa4c0000-0000-4000-8000-000000000002','totp',now(),now());
insert into private.admin_case_grants(id,operator_id,target_id,approved_by,action,expires_at) values('fa4c0000-0000-4000-8000-000000000003','fa4b0000-0000-4000-8000-000000000001','fa4b0000-0000-4000-8000-000000000002','fa4b0000-0000-4000-8000-000000000003','support_lookup',now()+interval '1 hour');
set local role authenticated; select set_config('request.jwt.claim.sub','fa4b0000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims',jsonb_build_object('sub','fa4b0000-0000-4000-8000-000000000001','aal','aal1','session_id','fa4c0000-0000-4000-8000-000000000002','amr',jsonb_build_array(jsonb_build_object('method','totp','timestamp',floor(extract(epoch from now()))-0)))::text,true);
select ok(not public.admin_mfa_ready(),'AAL1 not ready');
select throws_ok($$ select public.admin_support_lookup('fa4b0000-0000-4000-8000-000000000002','fa4c0000-0000-4000-8000-000000000003') $$,'42501',null,'AAL1 denies support');
select throws_ok($$ select public.admin_grant_coach_role('fa4b0000-0000-4000-8000-000000000002') $$,'42501',null,'AAL1 denies role grant');
select throws_ok($$ select public.admin_assign_coach_client('fa4b0000-0000-4000-8000-000000000003','fa4b0000-0000-4000-8000-000000000002') $$,'42501',null,'AAL1 denies assignment');
select throws_ok($$ select public.admin_assign_internal_plan('fa4b0000-0000-4000-8000-000000000002','coach') $$,'42501',null,'AAL1 denies billing');
select set_config('request.jwt.claims',jsonb_build_object('sub','fa4b0000-0000-4000-8000-000000000001','aal','aal2','session_id','fa4c0000-0000-4000-8000-000000000002','amr',jsonb_build_array(jsonb_build_object('method','totp','timestamp',floor(extract(epoch from now()))-0)))::text,true);
select ok(not public.admin_mfa_ready(),'Verified but unapproved factor denied');
select throws_ok($$ select public.admin_support_lookup('fa4b0000-0000-4000-8000-000000000002','fa4c0000-0000-4000-8000-000000000003') $$,'42501',null,'Unapproved factor cannot use valid case');
reset role;
insert into private.admin_mfa_approved_factors(factor_id,operator_id,approved_by) values('fa4c0000-0000-4000-8000-000000000001','fa4b0000-0000-4000-8000-000000000001','fa4b0000-0000-4000-8000-000000000003');
set local role authenticated; select set_config('request.jwt.claim.sub','fa4b0000-0000-4000-8000-000000000001',true);
select ok(public.admin_mfa_ready(),'Approved verified live session is ready');
select ok((select public.admin_support_lookup('fa4b0000-0000-4000-8000-000000000002','fa4c0000-0000-4000-8000-000000000003'))->>'member_id'='fa4b0000-0000-4000-8000-000000000002','AAL2 and scoped case succeeds');
select throws_ok($$ select * from private.admin_mfa_approved_factors $$,'42501',null,'Admin cannot read factor approvals');
select throws_ok($$ update private.admin_mfa_approved_factors set revoked_at=now() $$,'42501',null,'Admin cannot change factor approvals');
select throws_ok($$ select private.admin_support_lookup('fa4b0000-0000-4000-8000-000000000002','fa4c0000-0000-4000-8000-000000000003') $$,'42501',null,'Private implementation cannot bypass wrapper');
select throws_ok($$ select private.log_admin_operation_failure('support_lookup','42501','Administrator MFA verification required') $$,'42501',null,'Client cannot forge audit event');
select set_config('request.jwt.claims',jsonb_build_object('sub','fa4b0000-0000-4000-8000-000000000001','aal','aal2','session_id','fa4c0000-0000-4000-8000-000000000002','amr',jsonb_build_array(jsonb_build_object('method','totp','timestamp',floor(extract(epoch from now()))-901)))::text,true);
select ok(not public.admin_mfa_ready(),'Expired token AMR denied');
select throws_ok($$ select public.admin_support_lookup('fa4b0000-0000-4000-8000-000000000002','fa4c0000-0000-4000-8000-000000000003') $$,'42501',null,'Expired step-up denies case');
select set_config('request.jwt.claims',jsonb_build_object('sub','fa4b0000-0000-4000-8000-000000000001','aal','aal2','session_id','fa4c0000-0000-4000-8000-000000000002','amr',jsonb_build_array(jsonb_build_object('method','totp','timestamp',floor(extract(epoch from now()))+60)))::text,true);
select ok(not public.admin_mfa_ready(),'Future AMR denied');
select set_config('request.jwt.claims',jsonb_build_object('sub','fa4b0000-0000-4000-8000-000000000001','aal','aal2','session_id','fa4c0000-0000-4000-8000-000000000002','amr',jsonb_build_array(jsonb_build_object('method','password','timestamp',floor(extract(epoch from now()))-0)))::text,true);
select ok(not public.admin_mfa_ready(),'AAL2 without TOTP AMR denied');
select set_config('request.jwt.claims',jsonb_build_object('sub','fa4b0000-0000-4000-8000-000000000001','aal','aal2','session_id','not-a-uuid','amr',jsonb_build_array(jsonb_build_object('method','totp','timestamp',floor(extract(epoch from now()))-0)))::text,true);
select ok(not public.admin_mfa_ready(),'Invalid session claim fails closed');
select set_config('request.jwt.claims',jsonb_build_object('sub','fa4b0000-0000-4000-8000-000000000001','aal','aal2','session_id','fa4c0000-0000-4000-8000-000000000099','amr',jsonb_build_array(jsonb_build_object('method','totp','timestamp',floor(extract(epoch from now()))-0)))::text,true);
select ok(not public.admin_mfa_ready(),'Unknown session denied');
select set_config('request.jwt.claims',jsonb_build_object('sub','fa4b0000-0000-4000-8000-000000000001','aal','aal2','session_id','fa4c0000-0000-4000-8000-000000000002','amr',jsonb_build_array(jsonb_build_object('method','totp','timestamp',floor(extract(epoch from now()))-0)))::text,true);
reset role;
update auth.mfa_amr_claims set created_at=now()-interval '16 minutes',updated_at=now()-interval '16 minutes' where session_id='fa4c0000-0000-4000-8000-000000000002';
set local role authenticated; select set_config('request.jwt.claim.sub','fa4b0000-0000-4000-8000-000000000001',true);
select ok(not public.admin_mfa_ready(),'Fresh JWT cannot override stale server-side AMR');
reset role;
update auth.mfa_amr_claims set created_at=now(),updated_at=now() where session_id='fa4c0000-0000-4000-8000-000000000002'; update auth.sessions set aal='aal1' where id='fa4c0000-0000-4000-8000-000000000002';
set local role authenticated; select set_config('request.jwt.claim.sub','fa4b0000-0000-4000-8000-000000000001',true);
select ok(not public.admin_mfa_ready(),'Demoted live session denied');
reset role;
update auth.sessions set aal='aal2',not_after=now()-interval '1 second' where id='fa4c0000-0000-4000-8000-000000000002';
set local role authenticated; select set_config('request.jwt.claim.sub','fa4b0000-0000-4000-8000-000000000001',true);
select ok(not public.admin_mfa_ready(),'Expired live session denied');
reset role;
update auth.sessions set not_after=null where id='fa4c0000-0000-4000-8000-000000000002'; update private.admin_mfa_approved_factors set revoked_at=now() where factor_id='fa4c0000-0000-4000-8000-000000000001';
set local role authenticated; select set_config('request.jwt.claim.sub','fa4b0000-0000-4000-8000-000000000001',true);
select ok(not public.admin_mfa_ready(),'Owner revoke immediately denies existing JWT');
select throws_ok($$ select public.admin_support_lookup('fa4b0000-0000-4000-8000-000000000002','fa4c0000-0000-4000-8000-000000000003') $$,'42501',null,'Revoked approval cannot use case');
reset role;
update private.admin_mfa_approved_factors set revoked_at=null where factor_id='fa4c0000-0000-4000-8000-000000000001'; update auth.mfa_factors set status='unverified' where id='fa4c0000-0000-4000-8000-000000000001';
set local role authenticated; select set_config('request.jwt.claim.sub','fa4b0000-0000-4000-8000-000000000001',true);
select ok(not public.admin_mfa_ready(),'Unverified factor denied despite live AAL2');
reset role;
update auth.mfa_factors set status='verified' where id='fa4c0000-0000-4000-8000-000000000001';
set local role authenticated; select set_config('request.jwt.claim.sub','fa4b0000-0000-4000-8000-000000000001',true);
set local role authenticated; select set_config('request.jwt.claim.sub','fa4b0000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims',jsonb_build_object('sub','fa4b0000-0000-4000-8000-000000000002','aal','aal2','session_id','fa4c0000-0000-4000-8000-000000000002','amr',jsonb_build_array(jsonb_build_object('method','totp','timestamp',floor(extract(epoch from now()))-0)))::text,true);
select ok(not public.admin_mfa_ready(),'Another identity cannot borrow session');
select throws_ok($$ select public.admin_support_lookup('fa4b0000-0000-4000-8000-000000000002','fa4c0000-0000-4000-8000-000000000003') $$,'42501',null,'Non-admin cannot use stolen case/session');
set local role authenticated; select set_config('request.jwt.claim.sub','fa4b0000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims',jsonb_build_object('sub','fa4b0000-0000-4000-8000-000000000001','aal','aal2','session_id','fa4c0000-0000-4000-8000-000000000002','amr',jsonb_build_array(jsonb_build_object('method','totp','timestamp',floor(extract(epoch from now()))-0)))::text,true);
select ok(public.admin_mfa_ready(),'Original actor remains authorized');
reset role;
delete from auth.sessions where id='fa4c0000-0000-4000-8000-000000000002';
set local role authenticated; select set_config('request.jwt.claim.sub','fa4b0000-0000-4000-8000-000000000001',true);
select ok(not public.admin_mfa_ready(),'Deleted session immediately denies old JWT');
select throws_ok($$ select public.admin_support_lookup('fa4b0000-0000-4000-8000-000000000002','fa4c0000-0000-4000-8000-000000000003') $$,'42501',null,'Deleted session blocks case');
reset role;
select ok((select uses=1 from private.admin_case_grants where id='fa4c0000-0000-4000-8000-000000000003'),'Only successful call consumed grant');
select ok((select count(*)=1 from private.admin_case_audit where case_id='fa4c0000-0000-4000-8000-000000000003'),'Only successful call committed success audit');
select * from finish();
rollback;

\endif
