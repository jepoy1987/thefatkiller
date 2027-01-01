-- Local synthetic test only. No policy approval is seeded by the migration.
begin;
set local search_path=public,extensions,auth;
select no_plan();
select is((select count(*) from private.optional_feature_current),0::bigint,'No feature approved');
select is((select count(*) from private.tracking_policy_current),0::bigint,'No base policy approved');
select is((select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','p') and (not c.relrowsecurity or not exists(select 1 from pg_policy p where p.polrelid=c.oid and p.polname='tfk_tracking_only_lockdown' and not p.polpermissive))),0::bigint,'Every public table has restrictive lockdown');
select is((select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','p') and (has_table_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') or has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE'))),0::bigint,'No legacy public table grants to clients');
select is((select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.prokind='f' and has_function_privilege('authenticated',p.oid,'EXECUTE') and p.proname not in ('request_account_deletion','tfk_tracking_status','tfk_tracking_declare_age','tfk_tracking_accept_notices','tfk_tracking_processing_choice','tfk_tracking_complete_setup','tfk_tracking_record_check_in','tfk_optional_feature_status','tfk_optional_feature_choice','tfk_member_review_status','tfk_member_review_choice','tfk_member_billing_summary','tfk_member_tracking_export','tfk_admin_review_case','tfk_admin_review_access','tfk_member_fulfillment_status','tfk_member_reviewed_export','tfk_owner_review_access','tfk_owner_issue_review','tfk_owner_revoke_review','tfk_member_comprehensive_export','tfk_admin_resolve_sandbox_billing','tfk_member_sandbox_billing_evidence','tfk_member_reviewed_media_manifest','tfk_member_reviewed_media','tfk_member_redacted_privacy_context')),0::bigint,'No unreviewed authenticated public RPC');
select is((select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.prokind='f' and has_function_privilege('authenticated',p.oid,'EXECUTE') and p.proname not in ('tracking_status','tracking_declare_age','tracking_accept_notices','tracking_processing_choice','tracking_complete_setup','tracking_record_check_in','optional_feature_status','optional_feature_choice','member_review_status','member_review_choice','member_billing_summary','member_tracking_export','admin_review_case','admin_review_access','member_fulfillment_status','member_reviewed_export','owner_review_access','owner_issue_review','owner_revoke_review','member_comprehensive_export','admin_resolve_sandbox_billing','member_sandbox_billing_evidence','member_reviewed_media_manifest','member_reviewed_media','member_redacted_privacy_context')),0::bigint,'No legacy private implementation access');
select is((select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','private') and p.prokind='f' and has_function_privilege('anon',p.oid,'EXECUTE')),0::bigint,'Anonymous cannot invoke application RPCs');
select is((select count(*) from pg_policy p join pg_class c on c.oid=p.polrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='storage' and c.relname in ('objects','s3_multipart_uploads','s3_multipart_uploads_parts') and p.polname='tfk_tracking_only_lockdown' and not p.polpermissive),3::bigint,'Storage and multipart restrictive lockdown');
insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data)
values ('fa750000-0000-4000-8000-000000000001','authenticated','authenticated','adult-gate@example.test','{}','{}'),
('fa750000-0000-4000-8000-000000000002','authenticated','authenticated','minor-gate@example.test','{}','{}'),
('fa750000-0000-4000-8000-000000000003','authenticated','authenticated','unknown-gate@example.test','{}','{}');
insert into auth.sessions(id,user_id,aal,created_at,updated_at)
select ('fa751000-0000-4000-8000-00000000000'||n)::uuid,('fa750000-0000-4000-8000-00000000000'||n)::uuid,'aal1',now(),now() from generate_series(1,3) n;
insert into private.tracking_policy_documents(id,age_policy,reference_zone,terms_version,terms_text,privacy_version,privacy_text,processing_version,processing_text)
values ('fa752000-0000-4000-8000-000000000001','adult-test-v1','UTC','t1','Synthetic terms','p1','Synthetic privacy','c1','Synthetic processing'),
('fa752000-0000-4000-8000-000000000002','adult-test-v1','UTC','t2','Synthetic new terms','p2','Synthetic new privacy','c2','Synthetic new processing');
insert into private.tracking_policy_current values(true,'fa752000-0000-4000-8000-000000000001');
insert into private.optional_feature_documents(id,policy_id,feature,version,notice)
values ('fa753000-0000-4000-8000-000000000001','fa752000-0000-4000-8000-000000000001','weight','v1','Synthetic optional weight notice'),
('fa753000-0000-4000-8000-000000000002','fa752000-0000-4000-8000-000000000001','medication_journal','v1','Synthetic optional medication notice'),
('fa753000-0000-4000-8000-000000000003','fa752000-0000-4000-8000-000000000001','weight','v2','Synthetic changed weight notice');
insert into private.optional_feature_current(feature,document_id) values('weight','fa753000-0000-4000-8000-000000000001'),('medication_journal','fa753000-0000-4000-8000-000000000002');
select throws_ok($$update private.optional_feature_documents set notice='tamper'$$,'22023',null,'Notice immutable');
set local role authenticated;
select set_config('request.jwt.claim.sub','fa750000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"fa750000-0000-4000-8000-000000000001","session_id":"fa751000-0000-4000-8000-000000000001","role":"authenticated"}',true);
select is(public.tfk_tracking_status()->>'stage','eligibility_required','Unknown cannot inherit admission');
select is(public.tfk_optional_feature_status(),'[]'::jsonb,'No notices before base setup');
select throws_ok($$select public.tfk_optional_feature_choice('weight',null,null,null,true)$$,'42501',null,'Unknown eligibility cannot grant');
select throws_ok($$select * from public.profiles$$,'42501',null,'Unknown cannot read legacy profile');
select throws_ok($$select * from public.glp1_dose_logs$$,'42501',null,'Unknown cannot read medication');
select throws_ok($$select public.get_weekly_insight_source()$$,'42501',null,'Unknown cannot invoke insight source');
select throws_ok($$select public.get_client_coaching_summary()$$,'42501',null,'Unknown cannot invoke coaching RPC');
select throws_ok($$select public.get_accountability_score_input()$$,'42501',null,'Unknown cannot invoke scoring RPC');
select throws_ok($$select public.reserve_progress_upload('fake')$$,'42501',null,'Unknown cannot reserve storage');
select ok(public.tfk_tracking_declare_age('1990-01-01'),'Adult declaration accepted');
select is(public.tfk_optional_feature_status(),'[]'::jsonb,'Adult alone not enough');
select ok(public.tfk_tracking_accept_notices((public.tfk_tracking_status()->>'policyId')::uuid,public.tfk_tracking_status()#>>'{terms,digest}',public.tfk_tracking_status()#>>'{privacy,digest}',true,true),'Current notices accepted');
select ok(public.tfk_tracking_processing_choice((public.tfk_tracking_status()->>'policyId')::uuid,public.tfk_tracking_status()#>>'{processing,digest}',true),'Base processing granted');
select is(public.tfk_optional_feature_status(),'[]'::jsonb,'Permission before setup still insufficient');
select ok(public.tfk_tracking_complete_setup(),'Tracking setup ready');
select throws_ok($$insert into storage.objects(bucket_id,name) values('progress-photos','fa750000-0000-4000-8000-000000000001/test.jpg')$$,'42501',null,'Direct Storage upload denied even after eligibility');
select ok(public.tfk_tracking_record_check_in(),'Goal-free marker remains usable');
select is(jsonb_array_length(public.tfk_optional_feature_status()),2,'Two independent approved synthetic notices');
select ok(not (public.tfk_optional_feature_status()->0->>'consentCurrent')::boolean,'No default grant');
select throws_ok($$select public.tfk_optional_feature_choice('ai_food_photo',null,null,null,true)$$,'42501',null,'Unapproved feature denied');
select throws_ok($$select public.tfk_optional_feature_choice('weight','fa753000-0000-4000-8000-000000000001',null,'wrong',true)$$,'42501',null,'Invalid generation and digest denied');
select throws_ok($$select public.tfk_optional_feature_choice('weight',null,null,null,null)$$,'42501',null,'Missing explicit choice denied');
select ok(public.tfk_optional_feature_choice('weight',(public.tfk_optional_feature_status()->1->>'documentId')::uuid,(public.tfk_optional_feature_status()->1->>'generation')::uuid,public.tfk_optional_feature_status()->1->>'digest',true),'Exact weight choice recorded');
select ok((public.tfk_optional_feature_status()->1->>'consentCurrent')::boolean,'Weight choice current');
select ok(not (public.tfk_optional_feature_status()->0->>'consentCurrent')::boolean,'Medication not automatically granted');
select is(public.tfk_optional_feature_status()->1->>'available','false','Consent does not activate legacy adapter');
select ok(public.tfk_optional_feature_choice('weight',(public.tfk_optional_feature_status()->1->>'documentId')::uuid,(public.tfk_optional_feature_status()->1->>'generation')::uuid,public.tfk_optional_feature_status()->1->>'digest',true),'Repeat grant idempotent');
select throws_ok($$select * from public.weight_entries$$,'42501',null,'Consenting adult still cannot access unreviewed legacy table');
select throws_ok($$select public.get_report_data(current_date,current_date,null)$$,'42501',null,'Consenting adult cannot access legacy summary');
select throws_ok($$select * from private.optional_feature_choices$$,'42501',null,'No direct consent table access');
select throws_ok($$select * from private.optional_feature_receipts$$,'42501',null,'No direct receipt access');
reset role;
select is((select count(*) from private.optional_feature_receipts),1::bigint,'Exactly one grant receipt');
update private.optional_feature_current set document_id='fa753000-0000-4000-8000-000000000003' where feature='weight';
set local role authenticated;
select ok(not (public.tfk_optional_feature_status()->1->>'consentCurrent')::boolean,'Notice rotation invalidates consent');
select ok(public.tfk_optional_feature_choice('weight',null,null,null,false),'Withdraw stale permission');
select ok(public.tfk_optional_feature_choice('weight',null,null,null,false),'Repeat withdrawal idempotent');
select ok(public.tfk_optional_feature_choice('weight',(public.tfk_optional_feature_status()->1->>'documentId')::uuid,(public.tfk_optional_feature_status()->1->>'generation')::uuid,public.tfk_optional_feature_status()->1->>'digest',true),'Explicit fresh grant');
select ok(public.tfk_tracking_processing_choice(null,null,false),'Withdraw baseline processing');
select is(public.tfk_optional_feature_status(),'[]'::jsonb,'Baseline withdrawal hides optional status');
select ok(public.tfk_optional_feature_choice('weight',null,null,null,false),'Withdrawal available even without base consent');
select throws_ok($$select public.tfk_tracking_record_check_in()$$,'42501',null,'Baseline withdrawal blocks tracking');
select ok(public.tfk_tracking_processing_choice((public.tfk_tracking_status()->>'policyId')::uuid,public.tfk_tracking_status()#>>'{processing,digest}',true),'Explicit baseline regrant');
select ok(not (public.tfk_optional_feature_status()->1->>'consentCurrent')::boolean,'Optional choice is still withdrawn after base regrant');
select ok(public.tfk_optional_feature_choice('weight',(public.tfk_optional_feature_status()->1->>'documentId')::uuid,(public.tfk_optional_feature_status()->1->>'generation')::uuid,public.tfk_optional_feature_status()->1->>'digest',true),'New optional grant after base regrant');
select ok(public.tfk_tracking_processing_choice(null,null,false),'Withdraw base while optional grant exists');
select ok(public.tfk_tracking_processing_choice((public.tfk_tracking_status()->>'policyId')::uuid,public.tfk_tracking_status()#>>'{processing,digest}',true),'Regrant base without regranting optional');
select ok(not (public.tfk_optional_feature_status()->1->>'consentCurrent')::boolean,'Base revision invalidates even an unwithdrawn optional grant');
reset role;
update private.optional_feature_current set document_id='fa753000-0000-4000-8000-000000000001' where feature='weight';
set local role authenticated;
select ok(not (public.tfk_optional_feature_status()->1->>'consentCurrent')::boolean,'Republishing old optional document requires fresh generation');
select throws_ok($$select public.tfk_optional_feature_choice('weight',(public.tfk_optional_feature_status()->0->>'documentId')::uuid,(public.tfk_optional_feature_status()->0->>'generation')::uuid,public.tfk_optional_feature_status()->0->>'digest',true)$$,'42501',null,'Cross-feature notice cannot grant weight');
select set_config('request.jwt.claim.sub','fa750000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"fa750000-0000-4000-8000-000000000002","session_id":"fa751000-0000-4000-8000-000000000002","role":"authenticated"}',true);
select ok(not public.tfk_tracking_declare_age(current_date),'Underage restricted');
select is(public.tfk_optional_feature_status(),'[]'::jsonb,'Minor cannot access optional notices');
select throws_ok($$select public.tfk_optional_feature_choice('weight',null,null,null,true)$$,'42501',null,'Minor cannot grant');
select ok(public.request_account_deletion('DELETE MY ACCOUNT'),'Restricted account may request deletion');
reset role;
select ok(exists(select 1 from private.account_deletions where user_id='fa750000-0000-4000-8000-000000000002'),'Deletion queued');
update private.tracking_policy_current set policy_id='fa752000-0000-4000-8000-000000000002';
select throws_ok($$update private.tracking_policy_current set policy_id='fa752000-0000-4000-8000-000000000001'$$,'23505',null,'Base policy rollback cannot resurrect acceptance');
delete from auth.users where id='fa750000-0000-4000-8000-000000000001';
select is((select count(*) from private.optional_feature_choices),0::bigint,'Deletion cascades optional choices');
select is((select count(*) from private.optional_feature_receipts),0::bigint,'Deletion cascades optional receipts');
select * from finish();
rollback;
