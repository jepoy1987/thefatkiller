-- Two-stage release contract: preserve original behavioral assertions on the
-- pre-lockdown database; prove the deliberately denied surface on the full
-- tracking-only privacy stack. Both stages are mandatory in the release gate.
select (to_regclass('private.optional_feature_current') is not null
 or exists(select 1 from pg_policy where polname='tfk_tracking_only_lockdown')) as tfk_current_contract \gset
\if :tfk_current_contract
\set locked_tables '{"public.food_logs","public.foods","public.glp1_dose_logs","public.glp1_medication_profiles","public.glp1_symptom_logs","public.saved_meal_items","public.saved_meals","public.user_subscriptions"}'
\set locked_functions '{"public.has_current_feature","public.log_saved_meal","public.replay_safe_mutation"}'
\set locked_calls '{"select public.replay_safe_mutation(null::text,null::text,null::jsonb)"}'
\ir contracts/legacy_tracking_lockdown.sql
\else
-- Synthetic fixtures only; this script always rolls back.
-- Run against an isolated migration test database, or an explicitly approved staging transaction.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions, auth;
select plan(44);

insert into auth.users(instance_id,id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at) values
('00000000-0000-0000-0000-000000000000','fa2a0000-0000-4000-8000-000000000001','authenticated','authenticated','phase2a-fixture-a@example.test','',now(),'{}','{}',now(),now()),
('00000000-0000-0000-0000-000000000000','fa2a0000-0000-4000-8000-000000000002','authenticated','authenticated','phase2a-fixture-b@example.test','',now(),'{}','{}',now(),now()),
('00000000-0000-0000-0000-000000000000','fa2a0000-0000-4000-8000-000000000003','authenticated','authenticated','phase2a-fixture-free@example.test','',now(),'{}','{}',now(),now());
insert into public.user_subscriptions(user_id,plan_id,status,provider)
select u.id,p.id,'active','internal' from (values ('fa2a0000-0000-4000-8000-000000000001'::uuid),('fa2a0000-0000-4000-8000-000000000002'::uuid)) u(id)
cross join public.plans p where p.code='premium';

-- All IDs referenced here are deliberately synthetic; never inspect unrelated data.
insert into public.glp1_medication_profiles(id,user_id,medication_name) values
('fa2a0000-0000-4000-8000-000000000011','fa2a0000-0000-4000-8000-000000000001','semaglutide'),
('fa2a0000-0000-4000-8000-000000000012','fa2a0000-0000-4000-8000-000000000001','tirzepatide'),
('fa2a0000-0000-4000-8000-000000000013','fa2a0000-0000-4000-8000-000000000002','semaglutide');
insert into public.glp1_dose_logs(id,user_id,medication_profile_id,event_type,taken_at) values
('fa2a0000-0000-4000-8000-000000000021','fa2a0000-0000-4000-8000-000000000001','fa2a0000-0000-4000-8000-000000000011','missed',now()),
('fa2a0000-0000-4000-8000-000000000022','fa2a0000-0000-4000-8000-000000000002','fa2a0000-0000-4000-8000-000000000013','missed',now());
insert into public.foods(id,owner_user_id,name,source,serving_size,serving_unit,calories,protein_g,carbs_g,fat_g) values
('fa2a0000-0000-4000-8000-000000000041','fa2a0000-0000-4000-8000-000000000001','Phase 2A fixture A','manual',1,'serving',1,0,0,0),
('fa2a0000-0000-4000-8000-000000000042','fa2a0000-0000-4000-8000-000000000002','Phase 2A fixture B','manual',1,'serving',1,0,0,0),
('fa2a0000-0000-4000-8000-000000000043',null,'Phase 2A fixture shared','system',1,'serving',1,0,0,0);
insert into public.saved_meals(id,user_id,name) values
('fa2a0000-0000-4000-8000-000000000061','fa2a0000-0000-4000-8000-000000000001','Phase 2A valid fixture'),
('fa2a0000-0000-4000-8000-000000000062','fa2a0000-0000-4000-8000-000000000002','Phase 2A other fixture'),
('fa2a0000-0000-4000-8000-000000000063','fa2a0000-0000-4000-8000-000000000001','Phase 2A legacy invalid fixture');
-- Privileged setup simulates a legacy incorrect reference without touching real rows.
insert into public.saved_meal_items(id,saved_meal_id,food_id,food_name_snapshot,servings,serving_size_snapshot,serving_unit_snapshot,calories,protein_g,carbs_g,fat_g) values
('fa2a0000-0000-4000-8000-000000000071','fa2a0000-0000-4000-8000-000000000063','fa2a0000-0000-4000-8000-000000000042','Legacy synthetic fixture',1,1,'serving',1,0,0,0),
('fa2a0000-0000-4000-8000-000000000072','fa2a0000-0000-4000-8000-000000000063','fa2a0000-0000-4000-8000-000000000041','Valid synthetic fixture',1,1,'serving',1,0,0,0);

set local role authenticated;
select set_config('request.jwt.claim.sub','fa2a0000-0000-4000-8000-000000000001',true);
select is(public.has_current_feature('glp1_journal'),true,'Premium fixture has journal access');
select lives_ok($$insert into public.glp1_symptom_logs(id,user_id,medication_profile_id,dose_log_id,logged_at) values('fa2a0000-0000-4000-8000-000000000031','fa2a0000-0000-4000-8000-000000000001','fa2a0000-0000-4000-8000-000000000011','fa2a0000-0000-4000-8000-000000000021',now())$$,'Matching same-owner symptom link accepted');
select lives_ok($$insert into public.glp1_symptom_logs(id,user_id,medication_profile_id,logged_at) values('fa2a0000-0000-4000-8000-000000000032','fa2a0000-0000-4000-8000-000000000001','fa2a0000-0000-4000-8000-000000000012',now())$$,'Profile-only symptom accepted');
select lives_ok($$insert into public.glp1_symptom_logs(id,user_id,logged_at) values('fa2a0000-0000-4000-8000-000000000033','fa2a0000-0000-4000-8000-000000000001',now())$$,'Unlinked symptom accepted');
select throws_ok($$insert into public.glp1_symptom_logs(user_id,medication_profile_id,dose_log_id,logged_at) values('fa2a0000-0000-4000-8000-000000000001','fa2a0000-0000-4000-8000-000000000012','fa2a0000-0000-4000-8000-000000000021',now())$$,'42501',null,'Same-owner mismatched dose insert rejected by policy');
select throws_ok($$insert into public.glp1_symptom_logs(user_id,medication_profile_id,dose_log_id,logged_at) values('fa2a0000-0000-4000-8000-000000000001','fa2a0000-0000-4000-8000-000000000011','fa2a0000-0000-4000-8000-000000000022',now())$$,'42501',null,'Other-owner dose rejected');
select throws_ok($$insert into public.glp1_symptom_logs(user_id,medication_profile_id,logged_at) values('fa2a0000-0000-4000-8000-000000000001','fa2a0000-0000-4000-8000-000000000013',now())$$,'42501',null,'Other-owner medication rejected');
select throws_ok($$update public.glp1_symptom_logs set medication_profile_id='fa2a0000-0000-4000-8000-000000000012' where id='fa2a0000-0000-4000-8000-000000000031'$$,'42501',null,'Mismatched linked symptom update rejected');
select throws_ok($$update public.glp1_dose_logs set medication_profile_id='fa2a0000-0000-4000-8000-000000000012' where id='fa2a0000-0000-4000-8000-000000000021'$$,'23503',null,'Linked dose cannot be reassigned to another profile');
select lives_ok($$update public.glp1_dose_logs set notes='Synthetic note' where id='fa2a0000-0000-4000-8000-000000000021'$$,'Ordinary dose update remains allowed');
select lives_ok($$delete from public.glp1_dose_logs where id='fa2a0000-0000-4000-8000-000000000021'$$,'Deleting a dose preserves its symptom');
select is((select dose_log_id from public.glp1_symptom_logs where id='fa2a0000-0000-4000-8000-000000000031'),null::uuid,'Dose deletion clears only the dose link');
select is((select medication_profile_id from public.glp1_symptom_logs where id='fa2a0000-0000-4000-8000-000000000031'),'fa2a0000-0000-4000-8000-000000000011'::uuid,'Dose deletion keeps medication profile link');

select lives_ok($$insert into public.food_logs(id,user_id,food_id,meal_type,food_name_snapshot,servings,serving_size_snapshot,serving_unit_snapshot,calories,protein_g,carbs_g,fat_g) values('fa2a0000-0000-4000-8000-000000000051','fa2a0000-0000-4000-8000-000000000001','fa2a0000-0000-4000-8000-000000000041','breakfast','Own fixture',1,1,'serving',1,0,0,0)$$,'Own food reference accepted');
select lives_ok($$insert into public.food_logs(id,user_id,food_id,meal_type,food_name_snapshot,servings,serving_size_snapshot,serving_unit_snapshot,calories,protein_g,carbs_g,fat_g) values('fa2a0000-0000-4000-8000-000000000052','fa2a0000-0000-4000-8000-000000000001','fa2a0000-0000-4000-8000-000000000043','breakfast','Shared fixture',1,1,'serving',1,0,0,0)$$,'Shared catalog reference accepted');
select lives_ok($$insert into public.food_logs(id,user_id,food_id,meal_type,food_name_snapshot,servings,serving_size_snapshot,serving_unit_snapshot,calories,protein_g,carbs_g,fat_g) values('fa2a0000-0000-4000-8000-000000000053','fa2a0000-0000-4000-8000-000000000001',null,'breakfast','Unlinked fixture',1,1,'serving',1,0,0,0)$$,'Null food reference accepted');
select throws_ok($$insert into public.food_logs(user_id,food_id,meal_type,food_name_snapshot,servings,serving_size_snapshot,serving_unit_snapshot,calories,protein_g,carbs_g,fat_g) values('fa2a0000-0000-4000-8000-000000000001','fa2a0000-0000-4000-8000-000000000042','breakfast','Forbidden fixture',1,1,'serving',1,0,0,0)$$,'42501',null,'Other-owner food reference denied on insert');
select throws_ok($$update public.food_logs set food_id='fa2a0000-0000-4000-8000-000000000042' where id='fa2a0000-0000-4000-8000-000000000051'$$,'42501',null,'Other-owner food reference denied on update');
select lives_ok($$update public.food_logs set notes='Synthetic note' where id='fa2a0000-0000-4000-8000-000000000051'$$,'Ordinary food log update allowed');
select lives_ok($$insert into public.saved_meal_items(id,saved_meal_id,food_id,food_name_snapshot,servings,serving_size_snapshot,serving_unit_snapshot,calories,protein_g,carbs_g,fat_g) values('fa2a0000-0000-4000-8000-000000000073','fa2a0000-0000-4000-8000-000000000061','fa2a0000-0000-4000-8000-000000000041','Own fixture',2,1,'serving',1,0,0,0)$$,'Saved meal allows own food');
select lives_ok($$insert into public.saved_meal_items(id,saved_meal_id,food_id,food_name_snapshot,servings,serving_size_snapshot,serving_unit_snapshot,calories,protein_g,carbs_g,fat_g) values('fa2a0000-0000-4000-8000-000000000074','fa2a0000-0000-4000-8000-000000000061','fa2a0000-0000-4000-8000-000000000043','Shared fixture',1,1,'serving',1,0,0,0)$$,'Saved meal allows shared catalog food');
select lives_ok($$insert into public.saved_meal_items(id,saved_meal_id,food_id,food_name_snapshot,servings,serving_size_snapshot,serving_unit_snapshot,calories,protein_g,carbs_g,fat_g) values('fa2a0000-0000-4000-8000-000000000075','fa2a0000-0000-4000-8000-000000000061',null,'Unlinked fixture',1,1,'serving',1,0,0,0)$$,'Saved meal allows unlinked snapshot');
select throws_ok($$insert into public.saved_meal_items(saved_meal_id,food_id,food_name_snapshot,servings,serving_size_snapshot,serving_unit_snapshot,calories,protein_g,carbs_g,fat_g) values('fa2a0000-0000-4000-8000-000000000061','fa2a0000-0000-4000-8000-000000000042','Forbidden fixture',1,1,'serving',1,0,0,0)$$,'42501',null,'Saved meal rejects another user food');
select throws_ok($$update public.saved_meal_items set food_id='fa2a0000-0000-4000-8000-000000000042' where id='fa2a0000-0000-4000-8000-000000000073'$$,'42501',null,'Saved meal rejects cross-owner reference update');
select throws_ok($$update public.saved_meal_items set saved_meal_id='fa2a0000-0000-4000-8000-000000000062' where id='fa2a0000-0000-4000-8000-000000000073'$$,'42501',null,'Saved meal rejects other-owner meal reassignment');
select is((select count(*)::int from public.log_saved_meal('fa2a0000-0000-4000-8000-000000000061','lunch',now())),3,'Valid saved meal logs all three items');
select is((select calories::int from public.food_logs where user_id='fa2a0000-0000-4000-8000-000000000001' and food_name_snapshot='Own fixture' and meal_type='lunch'),2,'Saved meal preserves snapshot scaling');
select throws_ok($$select * from public.log_saved_meal('fa2a0000-0000-4000-8000-000000000063','dinner',now())$$,'42501',null,'Direct saved-meal RPC fails closed on legacy invalid reference');
select throws_ok($$select public.replay_safe_mutation((floor(extract(epoch from clock_timestamp())*1000)::bigint)::text || ':fa2a0000-0000-4000-8000-000000000081','saved_meal',jsonb_build_object('id','fa2a0000-0000-4000-8000-000000000063','meal_type','dinner','logged_at',now()))$$,'42501',null,'Privileged replay wrapper also rejects invalid legacy reference');
select is((select count(*)::int from public.food_logs where user_id='fa2a0000-0000-4000-8000-000000000001' and meal_type='dinner'),0,'Rejected saved meals create no partial logs');
select is(jsonb_array_length(public.replay_safe_mutation((floor(extract(epoch from clock_timestamp())*1000)::bigint)::text || ':fa2a0000-0000-4000-8000-000000000082','saved_meal',jsonb_build_object('id','fa2a0000-0000-4000-8000-000000000061','meal_type','snack','logged_at',now()))->'ids'),3,'Replay wrapper preserves valid saved meal logging');

select throws_ok($$select public.replay_safe_mutation((floor(extract(epoch from clock_timestamp())*1000)::bigint)::text || ':fa2a0000-0000-4000-8000-000000000083','food_log',jsonb_build_object('food_id','fa2a0000-0000-4000-8000-000000000042','meal_type','snack','food_name_snapshot','Forbidden fixture','servings',1,'serving_size_snapshot',1,'serving_unit_snapshot','serving','calories',1,'protein_g',0,'carbs_g',0,'fat_g',0,'logged_at',now()))$$,'42501',null,'Existing direct-food replay guard remains active');
select lives_ok($$delete from public.foods where id='fa2a0000-0000-4000-8000-000000000041'$$,'Deleting an owned food still works');
select is((select food_id from public.food_logs where id='fa2a0000-0000-4000-8000-000000000051'),null::uuid,'Deleted food clears food log reference');
select is((select food_id from public.saved_meal_items where id='fa2a0000-0000-4000-8000-000000000073'),null::uuid,'Deleted food clears saved meal item reference');
select is((select food_name_snapshot from public.food_logs where id='fa2a0000-0000-4000-8000-000000000051'),'Own fixture','Deleted food preserves log snapshot');

-- RLS alone cannot protect trusted writers; verify the FK even outside member role.
reset role;
select set_config('request.jwt.claim.sub','',true);
select lives_ok($$insert into public.glp1_dose_logs(id,user_id,medication_profile_id,event_type,taken_at) values('fa2a0000-0000-4000-8000-000000000023','fa2a0000-0000-4000-8000-000000000001','fa2a0000-0000-4000-8000-000000000011','missed',now())$$,'Privileged fixture can create valid dose');
select throws_ok($$insert into public.glp1_symptom_logs(user_id,medication_profile_id,dose_log_id,logged_at) values('fa2a0000-0000-4000-8000-000000000001','fa2a0000-0000-4000-8000-000000000012','fa2a0000-0000-4000-8000-000000000023',now())$$,'23503',null,'Composite constraint protects even privileged writes');
set local role authenticated;


select set_config('request.jwt.claim.sub','fa2a0000-0000-4000-8000-000000000002',true);
select is((select count(*)::int from public.glp1_symptom_logs where user_id='fa2a0000-0000-4000-8000-000000000001'),0,'Other premium member cannot read first member symptoms');
select is((select count(*)::int from public.food_logs where user_id='fa2a0000-0000-4000-8000-000000000001'),0,'Other member cannot read first member food logs');
select set_config('request.jwt.claim.sub','fa2a0000-0000-4000-8000-000000000003',true);
select is(public.has_current_feature('glp1_journal'),false,'Free member still lacks journal entitlement');
select throws_ok($$insert into public.glp1_symptom_logs(user_id,logged_at) values('fa2a0000-0000-4000-8000-000000000003',now())$$,'42501',null,'Free member still cannot insert journal data');
set local role anon;
select set_config('request.jwt.claim.sub','',true);
select throws_ok($$select count(*) from public.glp1_symptom_logs where user_id='fa2a0000-0000-4000-8000-000000000001'$$,'42501',null,'Anonymous journal read denied');

select throws_ok($$select count(*) from public.food_logs where user_id='fa2a0000-0000-4000-8000-000000000001'$$,'42501',null,'Anonymous nutrition read denied');

select * from finish(true);
rollback;

\endif
