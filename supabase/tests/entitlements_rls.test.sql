-- Two-stage release contract: preserve original behavioral assertions on the
-- pre-lockdown database; prove the deliberately denied surface on the full
-- tracking-only privacy stack. Both stages are mandatory in the release gate.
select (to_regclass('private.optional_feature_current') is not null
 or exists(select 1 from pg_policy where polname='tfk_tracking_only_lockdown')) as tfk_current_contract \gset
\if :tfk_current_contract
\set locked_tables '{"public.plans","public.features","public.plan_entitlements","public.user_subscriptions","public.user_roles"}'
\set locked_functions '{"public.admin_assign_internal_plan","public.get_current_entitlements"}'
\set locked_calls '{"select public.get_current_entitlements()"}'
\ir contracts/legacy_tracking_lockdown.sql
\else
begin;
create extension if not exists pgtap;
set local search_path = public, extensions, auth;
select plan(22);

insert into auth.users (instance_id,id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at) values
('00000000-0000-0000-0000-000000000000','61616161-6161-4616-8616-616161616161','authenticated','authenticated','plans-a@example.test','',now(),'{}','{}',now(),now()),
('00000000-0000-0000-0000-000000000000','62626262-6262-4626-8626-626262626262','authenticated','authenticated','plans-b@example.test','',now(),'{}','{}',now(),now());

set local role authenticated;
select set_config('request.jwt.claim.sub','61616161-6161-4616-8616-616161616161',true);
select set_config('request.jwt.claims',jsonb_build_object('sub','61616161-6161-4616-8616-616161616161','aal','aal2','session_id','00000000-0000-4000-8000-000000000002','amr',jsonb_build_array(jsonb_build_object('method','totp','timestamp',floor(extract(epoch from now())))))::text,true);

select is((select count(*)::int from public.plans),3,'authenticated users read the plan catalog');
select is((select count(*)::int from public.features),14,'authenticated users read feature definitions');
select is((select count(*)::int from public.plan_entitlements),36,'authenticated users read the plan matrix');
select is((select plan_code from public.get_current_entitlements()),'free','no subscription resolves Free');
select is((select (limits->'progress_photos'->>'max_active')::int from public.get_current_entitlements()),3,'Free resolves a three-photo limit');
select throws_ok($$insert into public.plans(code,name) values('self_upgrade','Nope')$$,'42501',null,'normal users cannot add plans');
select throws_ok($$update public.plans set name='Changed' where code='free'$$,'42501',null,'normal users cannot modify plans');
select throws_ok($$insert into public.user_subscriptions(user_id,plan_id,status,provider) select '61616161-6161-4616-8616-616161616161',id,'active','internal' from public.plans where code='premium'$$,'42501',null,'users cannot self-upgrade');
select throws_ok($$select public.admin_assign_internal_plan('61616161-6161-4616-8616-616161616161','premium')$$,'42501',null,'non-admin cannot use staging assignment');
select throws_ok($$select provider_customer_id from public.user_subscriptions$$,'42501',null,'provider identifiers are not exposed');

reset role;
insert into public.user_subscriptions(user_id,plan_id,status,provider)
select '61616161-6161-4616-8616-616161616161',id,'active','internal' from public.plans where code='premium';
set local role authenticated;
select set_config('request.jwt.claim.sub','61616161-6161-4616-8616-616161616161',true);
select set_config('request.jwt.claims',jsonb_build_object('sub','61616161-6161-4616-8616-616161616161','aal','aal2','session_id','00000000-0000-4000-8000-000000000002','amr',jsonb_build_array(jsonb_build_object('method','totp','timestamp',floor(extract(epoch from now())))))::text,true);

select is((select plan_code from public.get_current_entitlements()),'premium','active Premium resolves Premium');
select ok((select limits->'progress_photos'->'max_active' = 'null'::jsonb from public.get_current_entitlements()),'Premium photo limit is unlimited');

select set_config('request.jwt.claim.sub','62626262-6262-4626-8626-626262626262',true);
select is((select count(*)::int from public.user_subscriptions),0,'users cannot read another subscription');
select throws_ok($$update public.user_subscriptions set status='active'$$,'42501',null,'users cannot update subscriptions');

reset role;
update public.user_subscriptions set status='canceled' where user_id='61616161-6161-4616-8616-616161616161';
set local role authenticated;
select set_config('request.jwt.claim.sub','61616161-6161-4616-8616-616161616161',true);
select set_config('request.jwt.claims',jsonb_build_object('sub','61616161-6161-4616-8616-616161616161','aal','aal2','session_id','00000000-0000-4000-8000-000000000002','amr',jsonb_build_array(jsonb_build_object('method','totp','timestamp',floor(extract(epoch from now())))))::text,true);

select is((select plan_code from public.get_current_entitlements()),'free','canceled paid access falls back to Free');
select is((select subscription_status::text from public.get_current_entitlements()),'canceled','fallback retains latest subscription status');

reset role;
update public.user_roles set role='admin' where user_id='61616161-6161-4616-8616-616161616161';
update private.admin_operations_config set internal_grants_enabled=true;
-- Synthetic MFA fixture: models the verified Auth session with an owner-approved factor.
insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values('00000000-0000-4000-8000-000000000001','61616161-6161-4616-8616-616161616161','totp','verified',now(),now());
insert into auth.sessions(id,user_id,factor_id,aal,created_at,updated_at) values('00000000-0000-4000-8000-000000000002','61616161-6161-4616-8616-616161616161','00000000-0000-4000-8000-000000000001','aal2',now(),now());
insert into auth.mfa_amr_claims(id,session_id,authentication_method,created_at,updated_at) values(gen_random_uuid(),'00000000-0000-4000-8000-000000000002','totp',now(),now());
insert into private.admin_mfa_approved_factors(factor_id,operator_id,approved_by) values('00000000-0000-4000-8000-000000000001','61616161-6161-4616-8616-616161616161','62626262-6262-4626-8626-626262626262');
insert into private.admin_case_grants(operator_id,target_id,approved_by,action,expires_at,plan_code,membership_end) values ('61616161-6161-4616-8616-616161616161','62626262-6262-4626-8626-626262626262','62626262-6262-4626-8626-626262626262','grant_internal_plan',now()+interval '1 hour','coach',now()+interval '7 days');

set local role authenticated;
select set_config('request.jwt.claim.sub','61616161-6161-4616-8616-616161616161',true);
select set_config('request.jwt.claims',jsonb_build_object('sub','61616161-6161-4616-8616-616161616161','aal','aal2','session_id','00000000-0000-4000-8000-000000000002','amr',jsonb_build_array(jsonb_build_object('method','totp','timestamp',floor(extract(epoch from now())))))::text,true);

select lives_ok($$select public.admin_assign_internal_plan('62626262-6262-4626-8626-626262626262','coach')$$,'verified admin can assign an internal plan');
select set_config('request.jwt.claim.sub','62626262-6262-4626-8626-626262626262',true);
select is((select plan_code from public.get_current_entitlements()),'coach','admin assignment resolves Coach for target user');
select ok((select is_internal_test from public.get_current_entitlements()),'internal assignment is identified as a test plan');
select throws_ok($$select public.admin_assign_internal_plan('62626262-6262-4626-8626-626262626262','premium')$$,'42501',null,'target user still cannot assign a plan');

reset role;
select throws_ok($$insert into public.user_subscriptions(user_id,plan_id,status,provider) select '62626262-6262-4626-8626-626262626262',id,'trialing','manual' from public.plans where code='premium'$$,'23505',null,'only one non-terminal subscription is allowed');
select is((select count(*)::int from public.user_roles where role='coach' and user_id in ('61616161-6161-4616-8616-616161616161','62626262-6262-4626-8626-626262626262')),0,'fixture roles remain separate from Coach plan assignments');

select * from finish();
rollback;

\endif
