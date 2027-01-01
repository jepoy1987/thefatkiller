-- Called by legacy suites after the server eligibility migration. All fixtures
-- are rolled back; neither the legacy permissions nor real data are modified.
begin;
set local search_path=public,extensions,auth;
select no_plan();
select ok(to_regprocedure('public.tfk_member_reviewed_media(uuid)') is not null,
  'Complete privacy stack required; partial migrations cannot pass this contract');
select ok(cardinality(:'locked_tables'::text[]) + cardinality(:'locked_functions'::text[]) > 0,
  'Domain must enumerate its quarantined interfaces');

-- Effective privileges (including inherited/PUBLIC and column privileges).
select ok(coalesce(not has_table_privilege(r.role_name,to_regclass(t.rel),'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
  and not has_any_column_privilege(r.role_name,to_regclass(t.rel),'SELECT,INSERT,UPDATE,REFERENCES'),false),
  r.role_name||' has no direct privileges on '||t.rel)
from unnest(:'locked_tables'::text[]) t(rel)
cross join (values ('anon'),('authenticated')) r(role_name);
-- Every overload must exist and remain closed; absence is not success.
select ok(exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname||'.'||p.proname=f.name and p.prokind='f'), 'Legacy function exists: '||f.name)
from unnest(:'locked_functions'::text[]) f(name);
select ok(not has_function_privilege(r.role_name,p.oid,'EXECUTE'),
  r.role_name||' cannot execute '||p.oid::regprocedure::text)
from pg_proc p join pg_namespace n on n.oid=p.pronamespace
join unnest(:'locked_functions'::text[]) f(name) on n.nspname||'.'||p.proname=f.name
cross join (values ('anon'),('authenticated')) r(role_name)
where p.prokind='f';

-- An eligible member with an approved synthetic notice still has no direct
-- access. A different account's data and admin identity do not bypass the ACL.
insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data) values
 ('fa800100-0000-4000-8000-000000000001','authenticated','authenticated','contract-member@example.test','{}','{}'),
 ('fa800100-0000-4000-8000-000000000002','authenticated','authenticated','contract-admin@example.test','{}','{}');
insert into auth.sessions(id,user_id,aal,created_at,updated_at) values
 ('fa800200-0000-4000-8000-000000000001','fa800100-0000-4000-8000-000000000001','aal1',now(),now()),
 ('fa800200-0000-4000-8000-000000000002','fa800100-0000-4000-8000-000000000002','aal1',now(),now());
update public.user_roles set role='admin' where user_id='fa800100-0000-4000-8000-000000000002';
insert into private.tracking_policy_documents(id,age_policy,reference_zone,terms_version,terms_text,privacy_version,privacy_text,processing_version,processing_text)
 values('fa800300-0000-4000-8000-000000000001','adult-contract','UTC','t1','Synthetic terms','p1','Synthetic privacy','c1','Synthetic processing');
insert into private.tracking_policy_current values(true,'fa800300-0000-4000-8000-000000000001');
set local role authenticated;
select set_config('request.jwt.claim.sub','fa800100-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"fa800100-0000-4000-8000-000000000001","session_id":"fa800200-0000-4000-8000-000000000001","role":"authenticated"}',true);
select ok(public.tfk_tracking_declare_age('1990-01-01'),'Adult declaration succeeds');
select ok(public.tfk_tracking_accept_notices((public.tfk_tracking_status()->>'policyId')::uuid,public.tfk_tracking_status()#>>'{terms,digest}',public.tfk_tracking_status()#>>'{privacy,digest}',true,true),'Notices accepted');
select ok(public.tfk_tracking_processing_choice((public.tfk_tracking_status()->>'policyId')::uuid,public.tfk_tracking_status()#>>'{processing,digest}',true),'Tracking consent granted');
select ok(public.tfk_tracking_complete_setup(),'Tracking setup succeeds');
select ok(public.tfk_tracking_record_check_in(),'Essential tracking check-in works');
select throws_ok(format('select * from %s limit 1',rel),'42501',null,'Eligible member cannot read '||rel)
 from unnest(:'locked_tables'::text[]) t(rel);
select throws_ok(format('delete from %s where false',rel),'42501',null,'Eligible member cannot delete '||rel)
 from unnest(:'locked_tables'::text[]) t(rel);
select throws_ok(q,'42501',null,'Eligible member denied: '||q) from unnest(:'locked_calls'::text[]) t(q);
select set_config('request.jwt.claim.sub','fa800100-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"fa800100-0000-4000-8000-000000000002","session_id":"fa800200-0000-4000-8000-000000000002","role":"authenticated"}',true);
select throws_ok(format('select * from %s limit 1',rel),'42501',null,'Admin identity cannot read '||rel)
 from unnest(:'locked_tables'::text[]) t(rel);
select throws_ok(q,'42501',null,'Admin identity denied: '||q) from unnest(:'locked_calls'::text[]) t(q);
select is(public.tfk_member_tracking_export()->>'memberId','fa800100-0000-4000-8000-000000000002','Essential export remains actor-scoped');
select ok(public.request_account_deletion('DELETE MY ACCOUNT'),'Restricted account can request deletion');
reset role;
select is((select count(*) from private.account_deletions where user_id='fa800100-0000-4000-8000-000000000002'),1::bigint,'Deletion queued only for actor');
select * from finish();
rollback;
