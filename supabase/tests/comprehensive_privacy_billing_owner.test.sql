begin;
set local search_path=public,extensions,auth;
select no_plan();
select is((select count(*) from private.review_case_grants),0::bigint,'No grants seeded');
select is((select count(*) from private.review_case_resolutions),0::bigint,'No deliveries seeded');
insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data)
select ('fa780000-0000-4000-8000-00000000000'||n)::uuid,'authenticated','authenticated','synthetic-fulfillment-'||n||'@example.test','{}','{}' from generate_series(1,4)n;
update public.user_roles set role='admin' where user_id='fa780000-0000-4000-8000-000000000001';
insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values('fa781000-0000-4000-8000-000000000001','fa780000-0000-4000-8000-000000000001','totp','verified',now(),now());
insert into auth.sessions(id,user_id,factor_id,aal,created_at,updated_at) values
('fa782000-0000-4000-8000-000000000001','fa780000-0000-4000-8000-000000000001','fa781000-0000-4000-8000-000000000001','aal2',now(),now()),
('fa782000-0000-4000-8000-000000000002','fa780000-0000-4000-8000-000000000002',null,'aal1',now(),now()),
('fa782000-0000-4000-8000-000000000003','fa780000-0000-4000-8000-000000000003',null,'aal1',now(),now());
insert into auth.mfa_amr_claims(id,session_id,authentication_method,created_at,updated_at) values(gen_random_uuid(),'fa782000-0000-4000-8000-000000000001','totp',now(),now());
insert into private.admin_mfa_approved_factors(factor_id,operator_id,approved_by) values('fa781000-0000-4000-8000-000000000001','fa780000-0000-4000-8000-000000000001','fa780000-0000-4000-8000-000000000004');
insert into private.member_review_requests(user_id,kind,state,revision) values
('fa780000-0000-4000-8000-000000000002','full_data_access','queued_local',1),
('fa780000-0000-4000-8000-000000000002','cancellation_review','queued_local',1),
('fa780000-0000-4000-8000-000000000002','privacy_support','queued_local',1),
('fa780000-0000-4000-8000-000000000002','eligibility_review','queued_local',1),
('fa780000-0000-4000-8000-000000000003','full_data_access','queued_local',1);
insert into public.weight_entries(user_id,weight_kg,notes) values('fa780000-0000-4000-8000-000000000002',70,'synthetic private text excluded'),('fa780000-0000-4000-8000-000000000003',99,'other synthetic private text');
insert into public.saved_meals(id,user_id,name) values
('fa784000-0000-4000-8000-000000000001','fa780000-0000-4000-8000-000000000002','Own synthetic meal'),
('fa784000-0000-4000-8000-000000000002','fa780000-0000-4000-8000-000000000003','Other synthetic meal');
insert into public.saved_meal_items(saved_meal_id,food_name_snapshot,servings,serving_size_snapshot,serving_unit_snapshot,calories,protein_g,carbs_g,fat_g)
values ('fa784000-0000-4000-8000-000000000001','Own synthetic item',1,1,'unit',1,0,0,0),('fa784000-0000-4000-8000-000000000002','Other synthetic item',1,1,'unit',1,0,0,0);
select is((select count(*) from private.privacy_review_owners),0::bigint,'No owner enrollment seeded');
update public.user_roles set role='admin' where user_id='fa780000-0000-4000-8000-000000000004';
insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values('fa781000-0000-4000-8000-000000000004','fa780000-0000-4000-8000-000000000004','totp','verified',now(),now());
insert into auth.sessions(id,user_id,factor_id,aal,created_at,updated_at) values('fa782000-0000-4000-8000-000000000004','fa780000-0000-4000-8000-000000000004','fa781000-0000-4000-8000-000000000004','aal2',now(),now());
insert into auth.mfa_amr_claims(id,session_id,authentication_method,created_at,updated_at) values(gen_random_uuid(),'fa782000-0000-4000-8000-000000000004','totp',now(),now());
insert into private.admin_mfa_approved_factors(factor_id,operator_id,approved_by) values('fa781000-0000-4000-8000-000000000004','fa780000-0000-4000-8000-000000000004','fa780000-0000-4000-8000-000000000001');
insert into private.privacy_review_owners(user_id,expires_at) values('fa780000-0000-4000-8000-000000000004',now()+interval '2 hours');
insert into private.member_review_requests(user_id,kind,state,revision) values('fa780000-0000-4000-8000-000000000003','cancellation_review','queued_local',1);
-- Existing sandbox adapter's synthetic claim -> attach -> reconcile sequence.
update auth.users set email_confirmed_at=now() where id='fa780000-0000-4000-8000-000000000003';
update public.profiles set onboarding_completed=true where id='fa780000-0000-4000-8000-000000000003';
insert into tfk_stripe_sandbox.allowed_users(user_id,enabled,expires_at) values('fa780000-0000-4000-8000-000000000003',true,now()+interval '1 hour');
select set_config('tfk.test.checkout',tfk_stripe_sandbox.claim_checkout('fa780000-0000-4000-8000-000000000003')::text,true);
select is(current_setting('tfk.test.checkout')::jsonb->>'state','claimed','Synthetic checkout claimed');
select ok(tfk_stripe_sandbox.attach_customer((current_setting('tfk.test.checkout')::jsonb->>'bindingId')::uuid,(current_setting('tfk.test.checkout')::jsonb->>'reservationId')::uuid,(current_setting('tfk.test.checkout')::jsonb->>'fence')::uuid,'cus_TFK78'),'Synthetic customer bound');
select ok(tfk_stripe_sandbox.attach_session((current_setting('tfk.test.checkout')::jsonb->>'bindingId')::uuid,(current_setting('tfk.test.checkout')::jsonb->>'reservationId')::uuid,(current_setting('tfk.test.checkout')::jsonb->>'fence')::uuid,'cs_test_TFK78'),'Synthetic session bound');
select ok(tfk_stripe_sandbox.record_checkout((current_setting('tfk.test.checkout')::jsonb->>'bindingId')::uuid,(current_setting('tfk.test.checkout')::jsonb->>'reservationId')::uuid,(current_setting('tfk.test.checkout')::jsonb->>'fence')::uuid,'cs_test_TFK78','complete',now()+interval '1 hour','sub_TFK78'),'Synthetic checkout completed');
select set_config('tfk.test.event',tfk_stripe_sandbox.claim_event('evt_TFK78',floor(extract(epoch from now()))::bigint,'cus_TFK78','sub_TFK78')::text,true);
select is(current_setting('tfk.test.event')::jsonb->>'state','claimed','Synthetic canonical event claimed');
select ok(tfk_stripe_sandbox.record_subscription((current_setting('tfk.test.event')::jsonb->>'bindingId')::uuid,(current_setting('tfk.test.event')::jsonb->>'reservationId')::uuid,(current_setting('tfk.test.event')::jsonb->>'fence')::uuid,'evt_TFK78',floor(extract(epoch from now()))::bigint,'cus_TFK78','cs_test_TFK78','sub_TFK78','canceled',now()-interval '1 day',now()+interval '1 day',null,true),'Canonical synthetic snapshot committed');
select is((select count(*) from tfk_stripe_sandbox.event_receipts where event_id='evt_TFK78'),1::bigint,'Committed receipt exists');
set local role anon;
select throws_ok($$select public.tfk_owner_review_access()$$,'42501',null,'Anonymous owner access denied');
select throws_ok($$select public.tfk_member_comprehensive_export()$$,'42501',null,'Anonymous export denied');
reset role;
set local role service_role;
select throws_ok($$select public.tfk_admin_resolve_sandbox_billing(null,true)$$,'42501',null,'Service cannot resolve cases');
select throws_ok($$select * from private.privacy_review_owners$$,'42501',null,'Service cannot enumerate owners');
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','fa780000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims',jsonb_build_object('sub','fa780000-0000-4000-8000-000000000001','aal','aal2','session_id','fa782000-0000-4000-8000-000000000001','amr',jsonb_build_array(jsonb_build_object('method','totp','timestamp',floor(extract(epoch from now())))))::text,true);
select is(public.tfk_owner_review_access(),'denied','Admin is not owner');
select throws_ok($$select public.tfk_owner_issue_review('fa780000-0000-4000-8000-000000000004','fa780000-0000-4000-8000-000000000002','full_data_access',1,1,true)$$,'42501',null,'Admin cannot issue');
select set_config('request.jwt.claim.sub','fa780000-0000-4000-8000-000000000004',true);
select set_config('request.jwt.claims','{"sub":"fa780000-0000-4000-8000-000000000004","session_id":"fa782000-0000-4000-8000-000000000004","aal":"aal1"}',true);
select is(public.tfk_owner_review_access(),'mfa_required','Owner AAL1 requires MFA');
select throws_ok($$select public.tfk_owner_issue_review('fa780000-0000-4000-8000-000000000001','fa780000-0000-4000-8000-000000000002','full_data_access',1,1,true)$$,'42501',null,'Owner AAL1 denied');
select set_config('request.jwt.claims',jsonb_build_object('sub','fa780000-0000-4000-8000-000000000004','aal','aal2','session_id','fa782000-0000-4000-8000-000000000004','amr',jsonb_build_array(jsonb_build_object('method','totp','timestamp',floor(extract(epoch from now())))))::text,true);
select is(public.tfk_owner_review_access(),'ready','Enrolled owner with approved MFA');
select throws_ok($$select public.tfk_owner_issue_review('fa780000-0000-4000-8000-000000000001','fa780000-0000-4000-8000-000000000002','full_data_access',1,1,false)$$,'42501',null,'Explicit confirmation mandatory');
select throws_ok($$select public.tfk_owner_issue_review('fa780000-0000-4000-8000-000000000004','fa780000-0000-4000-8000-000000000002','full_data_access',1,1,true)$$,'42501',null,'No self-issued operator grant');
select throws_ok($$select public.tfk_owner_issue_review('fa780000-0000-4000-8000-000000000001','fa780000-0000-4000-8000-000000000002','full_data_access',99,1,true)$$,'42501',null,'No stale revision');
select set_config('tfk.test.export',public.tfk_owner_issue_review('fa780000-0000-4000-8000-000000000001','fa780000-0000-4000-8000-000000000002','full_data_access',1,1,true)::text,true);
select throws_ok($$select public.tfk_owner_issue_review('fa780000-0000-4000-8000-000000000001','fa780000-0000-4000-8000-000000000002','full_data_access',1,1,true)$$,'42501',null,'Duplicate active grant denied');
select set_config('tfk.test.billing',public.tfk_owner_issue_review('fa780000-0000-4000-8000-000000000001','fa780000-0000-4000-8000-000000000003','cancellation_review',1,1,true)::text,true);
select set_config('tfk.test.noevidence',public.tfk_owner_issue_review('fa780000-0000-4000-8000-000000000001','fa780000-0000-4000-8000-000000000002','cancellation_review',1,1,true)::text,true);
select set_config('tfk.test.revoked',public.tfk_owner_issue_review('fa780000-0000-4000-8000-000000000001','fa780000-0000-4000-8000-000000000002','privacy_support',1,24,true)::text,true);
select ok(public.tfk_owner_revoke_review(current_setting('tfk.test.revoked')::uuid,true),'Owner revokes own case');
reset role;
select ok((select expires_at<=(select expires_at from private.privacy_review_owners where user_id='fa780000-0000-4000-8000-000000000004') from private.review_case_grants where id=current_setting('tfk.test.revoked')::uuid),'Grant capped by owner enrollment');
set local role authenticated;
select set_config('request.jwt.claim.sub','fa780000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims',jsonb_build_object('sub','fa780000-0000-4000-8000-000000000001','aal','aal2','session_id','fa782000-0000-4000-8000-000000000001','amr',jsonb_build_array(jsonb_build_object('method','totp','timestamp',floor(extract(epoch from now())))))::text,true);
select throws_ok($$select public.tfk_admin_resolve_sandbox_billing(current_setting('tfk.test.export')::uuid,true)$$,'42501',null,'Cannot apply billing to export grant');
select throws_ok($$select public.tfk_admin_resolve_sandbox_billing(current_setting('tfk.test.noevidence')::uuid,true)$$,'42501',null,'No synthetic receipt cannot verify');
select throws_ok($$select public.tfk_admin_review_case(current_setting('tfk.test.revoked')::uuid,true)$$,'42501',null,'Revoked case denied');
select is(public.tfk_admin_review_case(current_setting('tfk.test.export')::uuid,true)->>'outcome','export_ready','Operator authorizes export');
reset role;
update tfk_stripe_sandbox.event_receipts set recorded_at=now()-interval '30 minutes' where event_id='evt_TFK78';
set local role authenticated;
select throws_ok($$select public.tfk_admin_resolve_sandbox_billing(current_setting('tfk.test.billing')::uuid,true)$$,'42501',null,'Stale receipt rejected');
reset role;
select is((select used_at from private.review_case_grants where id=current_setting('tfk.test.billing')::uuid),null::timestamptz,'Stale evidence did not consume grant');
update tfk_stripe_sandbox.event_receipts set recorded_at=now() where event_id='evt_TFK78';
set local role authenticated;
select is(public.tfk_admin_resolve_sandbox_billing(current_setting('tfk.test.billing')::uuid,true)->>'kind','cancellation_review','Verified sandbox case resolved');
select throws_ok($$select public.tfk_admin_resolve_sandbox_billing(current_setting('tfk.test.billing')::uuid,true)$$,'42501',null,'No replay');
select throws_ok($$select public.tfk_member_comprehensive_export()$$,'42501',null,'Operator cannot export member data');
select is(public.tfk_member_sandbox_billing_evidence(),'[]'::jsonb,'Operator cannot see member evidence');
reset role;
select is((select count(*) from private.review_sandbox_billing_evidence),1::bigint,'Exactly one verified evidence snapshot');
select is((select status from private.review_sandbox_billing_evidence),'canceled','Sandbox status only');
set local role authenticated;
select set_config('request.jwt.claim.sub','fa780000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"fa780000-0000-4000-8000-000000000002","session_id":"fa782000-0000-4000-8000-000000000002","aal":"aal1"}',true);
select set_config('tfk.test.payload',public.tfk_member_comprehensive_export()::text,true);
select is(current_setting('tfk.test.payload')::jsonb->>'scope','expanded_member_records','Explicit expanded scope');
select is(jsonb_array_length(current_setting('tfk.test.payload')::jsonb#>'{sections,weight}'),1,'Own row only');
select ok(current_setting('tfk.test.payload') like '%synthetic private text excluded%' and current_setting('tfk.test.payload') not like '%other synthetic private text%','Own authored note included; other members excluded');
select is(jsonb_array_length(current_setting('tfk.test.payload')::jsonb#>'{sections,savedMealItems}'),1,'Owner-scoped child rows only');
select ok(current_setting('tfk.test.payload') like '%Own synthetic item%' and current_setting('tfk.test.payload') not like '%Other synthetic item%','Cross-member nested data absent');
select ok(current_setting('tfk.test.payload') not like '%cus_TFK78%' and current_setting('tfk.test.payload') not like '%sub_TFK78%','Provider identities absent');
select is((select count(*) from jsonb_object_keys(current_setting('tfk.test.payload')::jsonb->'sections')),32::bigint,'Explicit section inventory');
select is(public.tfk_member_sandbox_billing_evidence(),'[]'::jsonb,'Other member cannot read evidence');
select ok(public.tfk_member_reviewed_export()?'trackingFoundation','Old export uses same delivery quota');
select ok(public.tfk_member_comprehensive_export()?'sections','Third combined delivery');
select throws_ok($$select public.tfk_member_comprehensive_export()$$,'42501',null,'Shared quota denies fourth delivery');
select set_config('request.jwt.claim.sub','fa780000-0000-4000-8000-000000000003',true);
select set_config('request.jwt.claims','{"sub":"fa780000-0000-4000-8000-000000000003","session_id":"fa782000-0000-4000-8000-000000000003","aal":"aal1"}',true);
select is(public.tfk_member_sandbox_billing_evidence()#>>'{0,scope}','sandbox_only','Member sees sandbox scope');
select is(public.tfk_member_sandbox_billing_evidence()#>>'{0,status}','canceled','Member sees verified historical snapshot');
select throws_ok($$select public.tfk_member_comprehensive_export()$$,'42501',null,'Other member has no export grant');
reset role;
select * from finish();
rollback;
