begin;
set local search_path=public,extensions,auth;
select no_plan();
select is((select count(*) from private.review_case_grants),0::bigint,'No grants seeded');
select is((select count(*) from private.review_case_resolutions),0::bigint,'No deliveries seeded');
insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data)
select ('fa790000-0000-4000-8000-00000000000'||n)::uuid,'authenticated','authenticated','synthetic-fulfillment-'||n||'@example.test','{}','{}' from generate_series(1,4)n;
update public.user_roles set role='admin' where user_id='fa790000-0000-4000-8000-000000000001';
insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values('fa791000-0000-4000-8000-000000000001','fa790000-0000-4000-8000-000000000001','totp','verified',now(),now());
insert into auth.sessions(id,user_id,factor_id,aal,created_at,updated_at) values
('fa792000-0000-4000-8000-000000000001','fa790000-0000-4000-8000-000000000001','fa791000-0000-4000-8000-000000000001','aal2',now(),now()),
('fa792000-0000-4000-8000-000000000002','fa790000-0000-4000-8000-000000000002',null,'aal1',now(),now()),
('fa792000-0000-4000-8000-000000000003','fa790000-0000-4000-8000-000000000003',null,'aal1',now(),now());
insert into auth.mfa_amr_claims(id,session_id,authentication_method,created_at,updated_at) values(gen_random_uuid(),'fa792000-0000-4000-8000-000000000001','totp',now(),now());
insert into private.admin_mfa_approved_factors(factor_id,operator_id,approved_by) values('fa791000-0000-4000-8000-000000000001','fa790000-0000-4000-8000-000000000001','fa790000-0000-4000-8000-000000000004');
insert into private.member_review_requests(user_id,kind,state,revision) values
('fa790000-0000-4000-8000-000000000002','full_data_access','queued_local',1),
('fa790000-0000-4000-8000-000000000002','cancellation_review','queued_local',1),
('fa790000-0000-4000-8000-000000000002','privacy_support','queued_local',1),
('fa790000-0000-4000-8000-000000000002','eligibility_review','queued_local',1),
('fa790000-0000-4000-8000-000000000003','full_data_access','queued_local',1);
insert into public.weight_entries(user_id,weight_kg,notes) values('fa790000-0000-4000-8000-000000000002',70,'synthetic private text excluded'),('fa790000-0000-4000-8000-000000000003',99,'other synthetic private text');
select set_config('tfk.test.png','89504e470d0a1a0a0000000d4948445200000004000000040802000000269309290000001449444154789c630cc8eb618001260624809b0300413c0152efc24fe10000000049454e44ae426082',true);
select set_config('tfk.test.sha','a5f114d982943fbce48f74c885620ea36741173040b5dbfe87a5f5253cf0f029',true);
select is((select count(*) from private.reviewed_media_delivery),0::bigint,'No staged bytes seeded');
select ok(private.review_png_container(decode(current_setting('tfk.test.png'),'hex')),'Synthetic PNG accepted');
select ok(not private.review_png_container(decode(current_setting('tfk.test.png'),'hex')||decode('00','hex')),'Trailing bytes rejected');
select ok(not private.review_png_container(decode('89504e470d0a1a0a','hex')),'Truncated PNG rejected');
insert into public.progress_photos(id,user_id,storage_path) values
('fa793000-0000-4000-8000-000000000001','fa790000-0000-4000-8000-000000000002','fa790000-0000-4000-8000-000000000002/a.png'),
('fa793000-0000-4000-8000-000000000002','fa790000-0000-4000-8000-000000000003','fa790000-0000-4000-8000-000000000003/b.png'),
('fa793000-0000-4000-8000-000000000003','fa790000-0000-4000-8000-000000000002','fa790000-0000-4000-8000-000000000002/c.png');
insert into storage.objects(id,bucket_id,name,owner_id,version,updated_at) values
('fa794000-0000-4000-8000-000000000001','progress-photos','fa790000-0000-4000-8000-000000000002/a.png','fa790000-0000-4000-8000-000000000002','v1',now()),
('fa794000-0000-4000-8000-000000000002','progress-photos','fa790000-0000-4000-8000-000000000003/b.png','fa790000-0000-4000-8000-000000000003','v1',now()),
('fa794000-0000-4000-8000-000000000003','progress-photos','fa790000-0000-4000-8000-000000000002/c.png','fa790000-0000-4000-8000-000000000002','v1',now());
-- Shared fixture includes real-looking markers solely to verify omission.
insert into public.coach_client_relationships(id,coach_user_id,client_user_id,status) values('fa795000-0000-4000-8000-000000000001','fa790000-0000-4000-8000-000000000004','fa790000-0000-4000-8000-000000000002','active');
insert into public.conversations(id,relationship_id) values('fa796000-0000-4000-8000-000000000001','fa795000-0000-4000-8000-000000000001');
insert into public.conversation_participants(conversation_id,user_id,participant_role,joined_at) values
('fa796000-0000-4000-8000-000000000001','fa790000-0000-4000-8000-000000000002','client',now()-interval '1 hour'),
('fa796000-0000-4000-8000-000000000001','fa790000-0000-4000-8000-000000000004','coach',now()-interval '1 hour');
insert into public.messages(conversation_id,origin,author_user_id,body) values
('fa796000-0000-4000-8000-000000000001','client','fa790000-0000-4000-8000-000000000002','own text mentions third party SECRET_OWN'),
('fa796000-0000-4000-8000-000000000001','coach','fa790000-0000-4000-8000-000000000004','SECRET_OTHER');
insert into public.coach_notes(coach_user_id,client_user_id,relationship_id,note,client_visible) values
('fa790000-0000-4000-8000-000000000004','fa790000-0000-4000-8000-000000000002','fa795000-0000-4000-8000-000000000001','SECRET_VISIBLE',true),
('fa790000-0000-4000-8000-000000000004','fa790000-0000-4000-8000-000000000002','fa795000-0000-4000-8000-000000000001','SECRET_PRIVATE',false);
select set_config('tfk.test.case',private.issue_review_case('fa790000-0000-4000-8000-000000000001','fa790000-0000-4000-8000-000000000002','fa790000-0000-4000-8000-000000000004','full_data_access',1,now()+interval '1 hour')::text,true);
select throws_ok($$select private.stage_reviewed_media(current_setting('tfk.test.case')::uuid,'progress_photo','fa793000-0000-4000-8000-000000000001','fa794000-0000-4000-8000-000000000001','v1',now(),decode(current_setting('tfk.test.png'),'hex'),current_setting('tfk.test.sha'),true)$$,'42501',null,'No staging before case resolution');
set local role anon;
select throws_ok($$select public.tfk_member_reviewed_media_manifest()$$,'42501',null,'Anonymous manifest denied');
select throws_ok($$select public.tfk_member_reviewed_media(null)$$,'42501',null,'Anonymous media denied');
reset role;
set local role service_role;
select throws_ok($$select * from private.reviewed_media_delivery$$,'42501',null,'Service direct bytes denied');
select throws_ok($$select private.purge_reviewed_media()$$,'42501',null,'Service purge denied');
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','fa790000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims',jsonb_build_object('sub','fa790000-0000-4000-8000-000000000001','aal','aal2','session_id','fa792000-0000-4000-8000-000000000001','amr',jsonb_build_array(jsonb_build_object('method','totp','timestamp',floor(extract(epoch from now())))))::text,true);
select is(public.tfk_admin_review_case(current_setting('tfk.test.case')::uuid,true)->>'outcome','export_ready','Operator authorizes existing export');
select throws_ok($$select private.stage_reviewed_media(null,null,null,null,null,null,null,null,true)$$,'42501',null,'Administrator cannot stage bytes through RPC');
select is(public.tfk_member_reviewed_media_manifest(),'[]'::jsonb,'Administrator cannot see member manifest');
reset role;
select throws_ok($$select private.stage_reviewed_media(current_setting('tfk.test.case')::uuid,'progress_photo','fa793000-0000-4000-8000-000000000002','fa794000-0000-4000-8000-000000000002','v1',now(),decode(current_setting('tfk.test.png'),'hex'),current_setting('tfk.test.sha'),true)$$,'42501',null,'Other member source denied');
select throws_ok($$select private.stage_reviewed_media(current_setting('tfk.test.case')::uuid,'progress_photo','fa793000-0000-4000-8000-000000000001','fa794000-0000-4000-8000-000000000001','stale',now(),decode(current_setting('tfk.test.png'),'hex'),current_setting('tfk.test.sha'),true)$$,'42501',null,'Stale object version denied');
select throws_ok($$select private.stage_reviewed_media(current_setting('tfk.test.case')::uuid,'progress_photo','fa793000-0000-4000-8000-000000000001','fa794000-0000-4000-8000-000000000001','v1',now(),decode(current_setting('tfk.test.png'),'hex'),repeat('0',64),true)$$,'22023',null,'Digest mismatch denied');
select throws_ok($$select private.stage_reviewed_media(current_setting('tfk.test.case')::uuid,'progress_photo','fa793000-0000-4000-8000-000000000001','fa794000-0000-4000-8000-000000000001','v1',now(),decode(current_setting('tfk.test.png'),'hex'),current_setting('tfk.test.sha'),false)$$,'22023',null,'Explicit review required');
select set_config('tfk.test.item',private.stage_reviewed_media(current_setting('tfk.test.case')::uuid,'progress_photo','fa793000-0000-4000-8000-000000000001','fa794000-0000-4000-8000-000000000001','v1',now(),decode(current_setting('tfk.test.png'),'hex'),current_setting('tfk.test.sha'),true)::text,true);
select set_config('tfk.test.item2',private.stage_reviewed_media(current_setting('tfk.test.case')::uuid,'progress_photo','fa793000-0000-4000-8000-000000000003','fa794000-0000-4000-8000-000000000003','v1',now(),decode(current_setting('tfk.test.png'),'hex'),current_setting('tfk.test.sha'),true)::text,true);
set local role authenticated;
select set_config('request.jwt.claim.sub','fa790000-0000-4000-8000-000000000003',true);
select set_config('request.jwt.claims','{"sub":"fa790000-0000-4000-8000-000000000003","session_id":"fa792000-0000-4000-8000-000000000003","aal":"aal1"}',true);
select is(public.tfk_member_reviewed_media_manifest(),'[]'::jsonb,'Other member cannot enumerate');
select throws_ok($$select public.tfk_member_reviewed_media(current_setting('tfk.test.item')::uuid)$$,'42501',null,'Other member cannot fetch item');
reset role;
update auth.sessions set created_at=now()-interval '30 minutes' where id='fa792000-0000-4000-8000-000000000002';
set local role authenticated;
select set_config('request.jwt.claim.sub','fa790000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"fa790000-0000-4000-8000-000000000002","session_id":"fa792000-0000-4000-8000-000000000002","aal":"aal1"}',true);
select throws_ok($$select public.tfk_member_reviewed_media(current_setting('tfk.test.item')::uuid)$$,'42501',null,'Stale session denied');
reset role;
update auth.sessions set created_at=now() where id='fa792000-0000-4000-8000-000000000002';
set local role authenticated;
select is(jsonb_array_length(public.tfk_member_reviewed_media_manifest()),2,'Member sees two reviewed copies');
select ok(public.tfk_member_reviewed_media_manifest()::text not like '%fa794000%' and public.tfk_member_reviewed_media_manifest()::text not like '%base64%','Manifest omits source and bytes');
select set_config('tfk.test.download',public.tfk_member_reviewed_media(current_setting('tfk.test.item')::uuid)::text,true);
select is(encode(decode(current_setting('tfk.test.download')::jsonb->>'base64','base64'),'hex'),current_setting('tfk.test.png'),'Actual PNG bytes delivered');
select is(current_setting('tfk.test.download')::jsonb->>'sha256',current_setting('tfk.test.sha'),'Downloaded digest matches');
select ok(public.tfk_member_reviewed_media(current_setting('tfk.test.item')::uuid)?'base64','Second delivery allowed');
select throws_ok($$select public.tfk_member_reviewed_media(current_setting('tfk.test.item')::uuid)$$,'42501',null,'Third delivery denied');
select set_config('tfk.test.redacted',public.tfk_member_redacted_privacy_context()::text,true);
select is(current_setting('tfk.test.redacted')::jsonb#>>'{sharedContext,ownAuthoredMessages}','1','Own authored message counted');
select is(current_setting('tfk.test.redacted')::jsonb#>>'{sharedContext,clientVisibleNotes}','1','Private coach notes not counted');
select ok(current_setting('tfk.test.redacted') not like '%SECRET_%' and current_setting('tfk.test.redacted') not like '%fa796000%' and current_setting('tfk.test.redacted') not like '%fa790000-0000-4000-8000-000000000004%','No shared text or third-party identities');
select is(current_setting('tfk.test.redacted')::jsonb->>'fulfillmentComplete','false','Completeness limitation explicit');
reset role;
update storage.objects set version='v2',updated_at=clock_timestamp() where id='fa794000-0000-4000-8000-000000000003';
set local role authenticated;
select is(public.tfk_member_reviewed_media_manifest(),'[]'::jsonb,'Replaced source omitted');
select throws_ok($$select public.tfk_member_reviewed_media(current_setting('tfk.test.item2')::uuid)$$,'42501',null,'Replaced source denied');
select ok(public.tfk_member_reviewed_export()?'scope','Context consumed shared JSON quota, second allowed');
select ok(public.tfk_member_comprehensive_export()?'scope','Third JSON allowed');
select throws_ok($$select public.tfk_member_redacted_privacy_context()$$,'42501',null,'Fourth combined JSON denied');
reset role;
select is(private.purge_reviewed_media(),1::bigint,'Exhausted copy purged');
select ok(private.revoke_review_case(current_setting('tfk.test.case')::uuid),'Owner revocation');
select is((select count(*) from private.reviewed_media_delivery),0::bigint,'Revocation purges remaining bytes immediately');
select is((select count(*) from private.reviewed_media_delivery_audit where action='delivered'),2::bigint,'Audit only successful deliveries');
select is((select count(*) from private.reviewed_media_delivery_audit where action='purged'),2::bigint,'Audit records purged copies without payload');
-- Independent second member: withdrawal and deletion pending each destroy copies.
select set_config('tfk.test.case3',private.issue_review_case('fa790000-0000-4000-8000-000000000001','fa790000-0000-4000-8000-000000000003','fa790000-0000-4000-8000-000000000004','full_data_access',1,now()+interval '1 hour')::text,true);
set local role authenticated;
select set_config('request.jwt.claim.sub','fa790000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims',jsonb_build_object('sub','fa790000-0000-4000-8000-000000000001','aal','aal2','session_id','fa792000-0000-4000-8000-000000000001','amr',jsonb_build_array(jsonb_build_object('method','totp','timestamp',floor(extract(epoch from now())))))::text,true);
select is(public.tfk_admin_review_case(current_setting('tfk.test.case3')::uuid,true)->>'outcome','export_ready','Second member case resolved');
reset role;
select set_config('tfk.test.item3',private.stage_reviewed_media(current_setting('tfk.test.case3')::uuid,'progress_photo','fa793000-0000-4000-8000-000000000002','fa794000-0000-4000-8000-000000000002','v1',now(),decode(current_setting('tfk.test.png'),'hex'),current_setting('tfk.test.sha'),true)::text,true);
update private.member_review_requests set state='withdrawn',revision=2 where user_id='fa790000-0000-4000-8000-000000000003' and kind='full_data_access';
select is((select count(*) from private.reviewed_media_delivery),0::bigint,'Withdrawal immediately purges');
update private.member_review_requests set state='queued_local',revision=3 where user_id='fa790000-0000-4000-8000-000000000003' and kind='full_data_access';
select set_config('tfk.test.case4',private.issue_review_case('fa790000-0000-4000-8000-000000000001','fa790000-0000-4000-8000-000000000003','fa790000-0000-4000-8000-000000000004','full_data_access',3,now()+interval '1 hour')::text,true);
set local role authenticated;
select is(public.tfk_admin_review_case(current_setting('tfk.test.case4')::uuid,true)->>'outcome','export_ready','New revision authorized');
reset role;
select set_config('tfk.test.item4',private.stage_reviewed_media(current_setting('tfk.test.case4')::uuid,'progress_photo','fa793000-0000-4000-8000-000000000002','fa794000-0000-4000-8000-000000000002','v1',now(),decode(current_setting('tfk.test.png'),'hex'),current_setting('tfk.test.sha'),true)::text,true);
set local role authenticated;
select set_config('request.jwt.claim.sub','fa790000-0000-4000-8000-000000000003',true);
select set_config('request.jwt.claims','{"sub":"fa790000-0000-4000-8000-000000000003","session_id":"fa792000-0000-4000-8000-000000000003","aal":"aal1"}',true);
select ok(public.request_account_deletion('DELETE MY ACCOUNT'),'Synthetic deletion requested');
select throws_ok($$select public.tfk_member_reviewed_media(current_setting('tfk.test.item4')::uuid)$$,'42501',null,'Pending deletion denies delivery');
reset role;
select is((select count(*) from private.reviewed_media_delivery),0::bigint,'Deletion request purges staged bytes');
select * from finish();
rollback;
