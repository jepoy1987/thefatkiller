begin;
set local search_path=public,extensions,auth;
select no_plan();
select is((select count(*) from private.review_case_grants),0::bigint,'No grants seeded');
select is((select count(*) from private.review_case_resolutions),0::bigint,'No deliveries seeded');
insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data)
select ('fa770000-0000-4000-8000-00000000000'||n)::uuid,'authenticated','authenticated','synthetic-fulfillment-'||n||'@example.test','{}','{}' from generate_series(1,4)n;
update public.user_roles set role='admin' where user_id='fa770000-0000-4000-8000-000000000001';
insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values('fa771000-0000-4000-8000-000000000001','fa770000-0000-4000-8000-000000000001','totp','verified',now(),now());
insert into auth.sessions(id,user_id,factor_id,aal,created_at,updated_at) values
('fa772000-0000-4000-8000-000000000001','fa770000-0000-4000-8000-000000000001','fa771000-0000-4000-8000-000000000001','aal2',now(),now()),
('fa772000-0000-4000-8000-000000000002','fa770000-0000-4000-8000-000000000002',null,'aal1',now(),now()),
('fa772000-0000-4000-8000-000000000003','fa770000-0000-4000-8000-000000000003',null,'aal1',now(),now());
insert into auth.mfa_amr_claims(id,session_id,authentication_method,created_at,updated_at) values(gen_random_uuid(),'fa772000-0000-4000-8000-000000000001','totp',now(),now());
insert into private.admin_mfa_approved_factors(factor_id,operator_id,approved_by) values('fa771000-0000-4000-8000-000000000001','fa770000-0000-4000-8000-000000000001','fa770000-0000-4000-8000-000000000004');
insert into private.member_review_requests(user_id,kind,state,revision) values
('fa770000-0000-4000-8000-000000000002','full_data_access','queued_local',1),
('fa770000-0000-4000-8000-000000000002','cancellation_review','queued_local',1),
('fa770000-0000-4000-8000-000000000002','privacy_support','queued_local',1),
('fa770000-0000-4000-8000-000000000002','eligibility_review','queued_local',1),
('fa770000-0000-4000-8000-000000000003','full_data_access','queued_local',1);
insert into public.weight_entries(user_id,weight_kg,notes) values('fa770000-0000-4000-8000-000000000002',70,'synthetic private text excluded'),('fa770000-0000-4000-8000-000000000003',99,'other synthetic private text');
insert into public.user_subscriptions(user_id,plan_id,status,provider,provider_customer_id,provider_subscription_id) select 'fa770000-0000-4000-8000-000000000002',id,'active','stripe','synthetic-private-customer','synthetic-private-subscription' from public.plans where code='premium';
select throws_ok($$select private.issue_review_case('fa770000-0000-4000-8000-000000000001','fa770000-0000-4000-8000-000000000002','fa770000-0000-4000-8000-000000000004','full_data_access',99,now()+interval '1 hour')$$,'42501',null,'Owner cannot issue stale request revision');
select set_config('tfk.test.export_case',private.issue_review_case('fa770000-0000-4000-8000-000000000001','fa770000-0000-4000-8000-000000000002','fa770000-0000-4000-8000-000000000004','full_data_access',1,now()+interval '1 hour')::text,true);
select set_config('tfk.test.bill_case',private.issue_review_case('fa770000-0000-4000-8000-000000000001','fa770000-0000-4000-8000-000000000002','fa770000-0000-4000-8000-000000000004','cancellation_review',1,now()+interval '1 hour')::text,true);
select set_config('tfk.test.revoked_case',private.issue_review_case('fa770000-0000-4000-8000-000000000001','fa770000-0000-4000-8000-000000000002','fa770000-0000-4000-8000-000000000004','privacy_support',1,now()+interval '1 hour')::text,true);
select set_config('tfk.test.stale_case',private.issue_review_case('fa770000-0000-4000-8000-000000000001','fa770000-0000-4000-8000-000000000002','fa770000-0000-4000-8000-000000000004','eligibility_review',1,now()+interval '1 hour')::text,true);
select ok(private.revoke_review_case(current_setting('tfk.test.revoked_case')::uuid),'Owner revokes exact grant');
update private.member_review_requests set revision=2,state='withdrawn' where user_id='fa770000-0000-4000-8000-000000000002' and kind='eligibility_review';
set local role anon;
select throws_ok($$select public.tfk_admin_review_case(null,true)$$,'42501',null,'Anonymous cannot fulfill');
select throws_ok($$select public.tfk_member_reviewed_export()$$,'42501',null,'Anonymous cannot export');
reset role;
set local role service_role;
select throws_ok($$select public.tfk_member_reviewed_export()$$,'42501',null,'Service role cannot use member RPC');
select throws_ok($$select * from private.review_case_grants$$,'42501',null,'Service role cannot read grants');
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','fa770000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"fa770000-0000-4000-8000-000000000002","session_id":"fa772000-0000-4000-8000-000000000002","aal":"aal1"}',true);
select is(public.tfk_admin_review_access(),'denied','Member not admin');
select throws_ok($$select public.tfk_admin_review_case(current_setting('tfk.test.export_case')::uuid,true)$$,'42501',null,'Ordinary member cannot resolve grant');
select throws_ok($$select private.issue_review_case(null,null,null,null,null,null)$$,'42501',null,'Member cannot mint grant');
select throws_ok($$select * from private.review_case_events$$,'42501',null,'Direct audit read denied');
select throws_ok($$select public.tfk_member_reviewed_export()$$,'42501',null,'No export before authorization');
select set_config('request.jwt.claim.sub','fa770000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"fa770000-0000-4000-8000-000000000001","session_id":"fa772000-0000-4000-8000-000000000001","aal":"aal1"}',true);
select is(public.tfk_admin_review_access(),'mfa_required','Admin AAL1 requires approved step-up');
select throws_ok($$select public.tfk_admin_review_case(current_setting('tfk.test.export_case')::uuid,true)$$,'42501',null,'Admin AAL1 denied');
select set_config('request.jwt.claims',jsonb_build_object('sub','fa770000-0000-4000-8000-000000000001','aal','aal2','session_id','fa772000-0000-4000-8000-000000000001','amr',jsonb_build_array(jsonb_build_object('method','totp','timestamp',floor(extract(epoch from now())))))::text,true);
select is(public.tfk_admin_review_access(),'ready','Live approved MFA ready');
select throws_ok($$select public.tfk_admin_review_case('fa779000-0000-4000-8000-000000000001',true)$$,'42501',null,'No arbitrary case');
select throws_ok($$select public.tfk_admin_review_case(current_setting('tfk.test.revoked_case')::uuid,true)$$,'42501',null,'Revoked grant denied');
select throws_ok($$select public.tfk_admin_review_case(current_setting('tfk.test.stale_case')::uuid,true)$$,'42501',null,'Withdrawn/stale request denied');
select is(public.tfk_admin_review_case(current_setting('tfk.test.export_case')::uuid,false)->>'kind','full_data_access','Exact case inspected');
select is(public.tfk_admin_review_case(current_setting('tfk.test.export_case')::uuid,true)->>'outcome','export_ready','Approved export authorization');
select throws_ok($$select public.tfk_admin_review_case(current_setting('tfk.test.export_case')::uuid,true)$$,'42501',null,'Consumed grant cannot replay');
select throws_ok($$select public.tfk_member_reviewed_export()$$,'42501',null,'Admin cannot download member export');
select is(public.tfk_admin_review_case(current_setting('tfk.test.bill_case')::uuid,true)->>'outcome','cancellation_unconfirmed','Active subscription not falsely canceled');
reset role;
select is((select cancel_at_period_end from public.user_subscriptions where user_id='fa770000-0000-4000-8000-000000000002'),false,'Billing not mutated');
select is((select count(*) from private.review_case_events where event='resolved'),2::bigint,'Resolution audit recorded');
select is((select count(*) from private.review_case_events where event='inspected'),1::bigint,'Inspection audit recorded');
select is((select count(*) from private.review_case_events where event='issued'),4::bigint,'Issuance audit recorded');
update auth.sessions set created_at=now()-interval '30 minutes' where id='fa772000-0000-4000-8000-000000000002';
set local role authenticated;
select set_config('request.jwt.claim.sub','fa770000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"fa770000-0000-4000-8000-000000000002","session_id":"fa772000-0000-4000-8000-000000000002","aal":"aal1"}',true);
select throws_ok($$select public.tfk_member_reviewed_export()$$,'42501',null,'Stale sign-in denied');
reset role;
update auth.sessions set created_at=now() where id='fa772000-0000-4000-8000-000000000002';
set local role authenticated;
select is((select x->>'outcome' from jsonb_array_elements(public.tfk_member_fulfillment_status()) x where x->>'kind'='full_data_access'),'export_ready','Member sees own fulfillment state');
-- Cache result in a transaction-local test setting to avoid consuming multiple deliveries.
select set_config('tfk.test.payload',public.tfk_member_reviewed_export()::text,true);
select is(current_setting('tfk.test.payload')::jsonb->>'scope','reviewed_account_subset','Export explicitly partial');
select is(current_setting('tfk.test.payload')::jsonb->>'memberId','fa770000-0000-4000-8000-000000000002','Export actor scoped');
select is(jsonb_array_length(current_setting('tfk.test.payload')::jsonb->'weightEntries'),1,'Only own weight entry');
select is((current_setting('tfk.test.payload')::jsonb#>>'{weightEntries,0,weightKg}')::numeric,70::numeric,'Own stored record returned');
select ok(current_setting('tfk.test.payload') not like '%synthetic private text%' and current_setting('tfk.test.payload') not like '%synthetic-private-%','No free text or provider identifiers');
select ok(current_setting('tfk.test.payload') not like '%fa770000-0000-4000-8000-000000000003%','Other user absent');
select ok(public.tfk_member_reviewed_export()?'trackingFoundation','Second delivery bounded');
select ok(public.tfk_member_reviewed_export()?'trackingFoundation','Third delivery bounded');
select throws_ok($$select public.tfk_member_reviewed_export()$$,'42501',null,'Fourth attempt denied');
select is((select x->>'downloadAvailable' from jsonb_array_elements(public.tfk_member_fulfillment_status()) x where x->>'kind'='full_data_access'),'false','Exhausted delivery status');
select set_config('request.jwt.claim.sub','fa770000-0000-4000-8000-000000000003',true);
select set_config('request.jwt.claims','{"sub":"fa770000-0000-4000-8000-000000000003","session_id":"fa772000-0000-4000-8000-000000000003","aal":"aal1"}',true);
select is(public.tfk_member_fulfillment_status(),'[]'::jsonb,'Other member sees no fulfillment');
select throws_ok($$select public.tfk_member_reviewed_export()$$,'42501',null,'Other member cannot borrow authorization');
reset role;
select is((select count(*) from private.review_case_events where event='downloaded'),3::bigint,'Delivery audit only successful downloads');
delete from auth.users where id='fa770000-0000-4000-8000-000000000002';
select is((select count(*) from private.review_case_resolutions),0::bigint,'Identity delete cascades authorization');
select is((select count(*) from private.review_case_events),11::bigint,'Minimal audit survives deletion');
select * from finish();
rollback;
