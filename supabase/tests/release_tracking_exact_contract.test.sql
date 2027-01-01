-- Full current-release contract. The historical database runs its preserved
-- 38 suites separately; this test must never be skipped on a release candidate.
begin;
set local search_path=public,extensions,auth;
select no_plan();
create temp table release_rpc(signature text primary key) on commit drop;
insert into release_rpc values
 ('public.request_account_deletion(text)'),
 ('public.tfk_tracking_status()'),
 ('public.tfk_tracking_declare_age(date)'),
 ('public.tfk_tracking_accept_notices(uuid,text,text,boolean,boolean)'),
 ('public.tfk_tracking_processing_choice(uuid,text,boolean)'),
 ('public.tfk_tracking_complete_setup()'),
 ('public.tfk_tracking_record_check_in()'),
 ('public.tfk_optional_feature_status()'),
 ('public.tfk_optional_feature_choice(text,uuid,uuid,text,boolean)'),
 ('public.tfk_member_review_status()'),
 ('public.tfk_member_review_choice(text,boolean,bigint,boolean)'),
 ('public.tfk_member_billing_summary()'),
 ('public.tfk_member_tracking_export()'),
 ('public.tfk_admin_review_case(uuid,boolean)'),
 ('public.tfk_admin_review_access()'),
 ('public.tfk_member_fulfillment_status()'),
 ('public.tfk_member_reviewed_export()'),
 ('public.tfk_owner_review_access()'),
 ('public.tfk_owner_issue_review(uuid,uuid,text,bigint,integer,boolean)'),
 ('public.tfk_owner_revoke_review(uuid,boolean)'),
 ('public.tfk_member_comprehensive_export()'),
 ('public.tfk_admin_resolve_sandbox_billing(uuid,boolean)'),
 ('public.tfk_member_sandbox_billing_evidence()'),
 ('public.tfk_member_reviewed_media_manifest()'),
 ('public.tfk_member_reviewed_media(uuid)'),
 ('public.tfk_member_redacted_privacy_context()');
insert into release_rpc select replace(signature,'public.tfk_','private.') from release_rpc where signature like 'public.tfk_%';
select ok(coalesce(has_function_privilege('authenticated',p.oid,'EXECUTE')
  and not has_function_privilege('anon',p.oid,'EXECUTE')
  and 'search_path=""'=any(p.proconfig)
  and not exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
    where a.grantee=0 and a.privilege_type='EXECUTE'),false),
  'Exact reviewed signature: '||r.signature)
from release_rpc r left join pg_proc p on p.oid=to_regprocedure(r.signature) order by r.signature;
select is((select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname in ('public','private') and p.prokind='f'
    and has_function_privilege('authenticated',p.oid,'EXECUTE')
    and not exists(select 1 from release_rpc r where to_regprocedure(r.signature)=p.oid)),0::bigint,
  'No unexpected callable signatures or overloads');
select is((select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname in ('public','private') and p.prokind='f'
    and has_function_privilege('anon',p.oid,'EXECUTE')),0::bigint,'No anonymous application RPC');
select is((select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
  cross join (values ('anon'),('authenticated')) r(role_name)
  where n.nspname in ('public','private') and c.relkind in ('r','p')
  and (has_table_privilege(r.role_name,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
       or has_any_column_privilege(r.role_name,c.oid,'SELECT,INSERT,UPDATE,REFERENCES'))),0::bigint,
  'No effective client table or column privilege in application schemas');
select is((select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
  where n.nspname='public' and c.relkind in ('v','m')),0::bigint,'No unreviewed public views');
select ok(not exists(select 1 from pg_roles where rolname in ('anon','authenticated') and (rolsuper or rolbypassrls))
  and not has_schema_privilege('anon','private','USAGE')
  and not has_schema_privilege('anon','public','CREATE')
  and not has_schema_privilege('authenticated','public','CREATE')
  and not has_schema_privilege('authenticated','private','CREATE'),'Client roles cannot bypass or create schema objects');
select is((select count(*) from storage.buckets where id in ('food-analysis','progress-photos') and not public),2::bigint,'Sensitive buckets remain private');
select is((select count(*) from pg_policy p join pg_class c on c.oid=p.polrelid join pg_namespace n on n.oid=c.relnamespace
  where n.nspname='storage' and c.relname in ('objects','s3_multipart_uploads','s3_multipart_uploads_parts')
    and p.polname='tfk_tracking_only_lockdown' and not p.polpermissive and c.relrowsecurity
    and pg_get_expr(p.polqual,p.polrelid)='false' and pg_get_expr(p.polwithcheck,p.polrelid)='false'),
  3::bigint,'Storage and multipart restrictions deny read and write');

-- The Storage API may return zero rows through restrictive RLS, or deny
-- before evaluation because a legacy policy helper is itself inaccessible.
-- Neither outcome may disclose a row. Other SQLSTATEs fail the test.
create function pg_temp.storage_read_closed() returns boolean language plpgsql security invoker set search_path='' as $$
begin
 return not exists(select 1 from storage.objects);
exception when insufficient_privilege then return true;
end; $$;
insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data) values
 ('fa801100-0000-4000-8000-000000000001','authenticated','authenticated','storage-contract-a@example.test','{}','{}'),
 ('fa801100-0000-4000-8000-000000000002','authenticated','authenticated','storage-contract-b@example.test','{}','{}');
insert into auth.sessions(id,user_id,aal,created_at,updated_at) values
 ('fa801200-0000-4000-8000-000000000001','fa801100-0000-4000-8000-000000000001','aal1',now(),now());
insert into storage.objects(bucket_id,name) values
 ('progress-photos','fa801100-0000-4000-8000-000000000001/own.png'),
 ('progress-photos','fa801100-0000-4000-8000-000000000002/other.png'),
 ('food-analysis','fa801100-0000-4000-8000-000000000003/orphan.png');
insert into private.tracking_policy_documents(id,age_policy,reference_zone,terms_version,terms_text,privacy_version,privacy_text,processing_version,processing_text)
 values('fa801300-0000-4000-8000-000000000001','adult-contract','UTC','t1','Synthetic terms','p1','Synthetic privacy','c1','Synthetic processing');
insert into private.tracking_policy_current values(true,'fa801300-0000-4000-8000-000000000001');
set local role authenticated;
select set_config('request.jwt.claim.sub','fa801100-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"fa801100-0000-4000-8000-000000000001","session_id":"fa801200-0000-4000-8000-000000000001","role":"authenticated"}',true);
select ok(pg_temp.storage_read_closed(),'Unknown member cannot read own, other or orphan metadata');
select ok(public.tfk_tracking_declare_age('1990-01-01'),'Adult declaration');
select ok(public.tfk_tracking_accept_notices((public.tfk_tracking_status()->>'policyId')::uuid,public.tfk_tracking_status()#>>'{terms,digest}',public.tfk_tracking_status()#>>'{privacy,digest}',true,true),'Current notices accepted');
select ok(public.tfk_tracking_processing_choice((public.tfk_tracking_status()->>'policyId')::uuid,public.tfk_tracking_status()#>>'{processing,digest}',true),'Tracking allowed');
select ok(public.tfk_tracking_complete_setup(),'Tracking enabled');
select set_config('request.method','GET',true);
select set_config('storage.operation','storage.object.get_authenticated',true);
select ok(pg_temp.storage_read_closed(),'Eligible member cannot download legacy metadata');
select set_config('storage.operation','storage.object.sign',true);
select ok(pg_temp.storage_read_closed(),'Signing denied');
select set_config('storage.operation','object.sign_many',true);
select ok(pg_temp.storage_read_closed(),'Batch signing denied');
select set_config('storage.operation','unknown.future.operation',true);
select ok(pg_temp.storage_read_closed(),'Unknown operation denied');
select set_config('request.method','POST',true);
select set_config('storage.operation','storage.object.upload',true);
select throws_ok($$insert into storage.objects(bucket_id,name) values('progress-photos','fa801100-0000-4000-8000-000000000001/new.png')$$,'42501',null,'Upload denied');
select ok(public.request_account_deletion('DELETE MY ACCOUNT'),'Account deletion remains available');
select ok(pg_temp.storage_read_closed(),'Post-deletion metadata remains closed');
reset role;
select is((select count(*) from storage.objects where name like 'fa801100-%'),3::bigint,'No synthetic source metadata changed');
select * from finish();
rollback;
