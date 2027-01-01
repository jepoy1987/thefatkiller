-- Two-stage release contract: preserve original behavioral assertions on the
-- pre-lockdown database; prove the deliberately denied surface on the full
-- tracking-only privacy stack. Both stages are mandatory in the release gate.
select (to_regclass('private.optional_feature_current') is not null
 or exists(select 1 from pg_policy where polname='tfk_tracking_only_lockdown')) as tfk_current_contract \gset
\if :tfk_current_contract
\set locked_tables '{"public.member_journey_progress","public.plans","public.user_subscriptions"}'
\set locked_functions '{}'
\set locked_calls '{}'
\ir contracts/legacy_tracking_lockdown.sql
\else
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions,auth;
select plan(13);
insert into auth.users(instance_id,id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated', name||'@journey.example.test', '',now(),'{}','{}',now(),now()
from (values ('f0111111-1111-4111-8111-111111111111','premium-a'),('f0222222-2222-4222-8222-222222222222','premium-b'),('f0333333-3333-4333-8333-333333333333','free'))u(id,name);
insert into public.user_subscriptions(user_id,plan_id,status,provider)
select u.id::uuid,p.id,'active','internal' from (values('f0111111-1111-4111-8111-111111111111'),('f0222222-2222-4222-8222-222222222222'))u(id) cross join public.plans p where p.code='premium';
set local role anon;
select throws_ok($$select * from public.member_journey_progress$$,'42501',null,'Anon denied');
set local role authenticated;
select set_config('request.jwt.claim.sub','f0333333-3333-4333-8333-333333333333',true);
select throws_ok($$insert into public.member_journey_progress(user_id,phase,step) values(auth.uid(),'lose',1)$$,'42501',null,'Free denied');
select is((select count(*)::int from public.member_journey_progress),0,'Free cannot read reviews');
select set_config('request.jwt.claim.sub','f0111111-1111-4111-8111-111111111111',true);
select lives_ok($$insert into public.member_journey_progress(user_id,phase,step) values(auth.uid(),'lose',1)$$,'Premium can review own step');
select is((select count(*)::int from public.member_journey_progress),1,'Only one own row');
select throws_ok($$insert into public.member_journey_progress(user_id,phase,step) values(auth.uid(),'lose',1)$$,'23505',null,'Duplicate rejected');
select throws_ok($$insert into public.member_journey_progress(user_id,phase,step) values(auth.uid(),'lose',5)$$,'23514',null,'Unknown step denied');
select throws_ok($$insert into public.member_journey_progress(user_id,phase,step) values('f0222222-2222-4222-8222-222222222222','lose',1)$$,'42501',null,'Other owner denied');
select throws_ok($$update public.member_journey_progress set step=2$$,'42501',null,'No update permission');
select set_config('request.jwt.claim.sub','f0222222-2222-4222-8222-222222222222',true);
select is((select count(*)::int from public.member_journey_progress),0,'Other Premium cannot read review');
with deleted as (delete from public.member_journey_progress returning 1) select is((select count(*)::int from deleted),0,'Other Premium cannot remove review');
select set_config('request.jwt.claim.sub','f0111111-1111-4111-8111-111111111111',true);
with deleted as (delete from public.member_journey_progress where phase='lose' and step=1 returning 1) select is((select count(*)::int from deleted),1,'Owner can undo review');
reset role;
update public.user_subscriptions set status='canceled' where user_id='f0111111-1111-4111-8111-111111111111';
set local role authenticated;
select set_config('request.jwt.claim.sub','f0111111-1111-4111-8111-111111111111',true);
select throws_ok($$insert into public.member_journey_progress(user_id,phase,step) values(auth.uid(),'lose',2)$$,'42501',null,'Expired access cannot review');
select * from finish();
rollback;

\endif
