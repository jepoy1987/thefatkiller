-- Two-stage release contract: preserve original behavioral assertions on the
-- pre-lockdown database; prove the deliberately denied surface on the full
-- tracking-only privacy stack. Both stages are mandatory in the release gate.
select (to_regclass('private.optional_feature_current') is not null
 or exists(select 1 from pg_policy where polname='tfk_tracking_only_lockdown')) as tfk_current_contract \gset
\if :tfk_current_contract
\set locked_tables '{"public.progress_photos","public.food_photo_analyses"}'
\set locked_functions '{"private.member_media_account_active","public.reserve_progress_upload"}'
\set locked_calls '{"select public.reserve_progress_upload(null::text)"}'
\ir contracts/legacy_tracking_lockdown.sql
\else
begin;
set local search_path = public, extensions;
select plan(17);

insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data) values
('f1111111-1111-4111-8111-111111111111','authenticated','authenticated','media-privacy-a@example.test','{}','{}'),
('f2222222-2222-4222-8222-222222222222','authenticated','authenticated','media-privacy-b@example.test','{}','{}');
insert into public.progress_photos(id,user_id,storage_path) values
('f3333333-3333-4333-8333-333333333333','f1111111-1111-4111-8111-111111111111','f1111111-1111-4111-8111-111111111111/a.jpg');
insert into public.food_photo_analyses(id,user_id,storage_path) values
('f4444444-4444-4444-8444-444444444444','f1111111-1111-4111-8111-111111111111','f1111111-1111-4111-8111-111111111111/f4444444-4444-4444-8444-444444444444-1.jpg');
-- Synthetic metadata only; roll back transaction. Real bytes tested separately.
insert into storage.objects(bucket_id,name) values
('progress-photos','f1111111-1111-4111-8111-111111111111/a.jpg'),
('food-analysis','f1111111-1111-4111-8111-111111111111/f4444444-4444-4444-8444-444444444444-1.jpg'),
('progress-photos','f2222222-2222-4222-8222-222222222222/b.jpg'),
('progress-photos','f5555555-5555-4555-8555-555555555555/orphan.jpg');

select ok(not has_function_privilege('anon','private.member_media_account_active()','EXECUTE'),'Anon cannot invoke private account predicate');
select ok(has_function_privilege('authenticated','private.member_media_account_active()','EXECUTE'),'Authenticated can evaluate own account predicate');
set local role authenticated;
select set_config('request.jwt.claim.sub','f1111111-1111-4111-8111-111111111111',true);
select ok(private.member_media_account_active(),'Active actor predicate true');
select is((select count(*)::int from storage.objects),2,'Ordinary SQL owner visibility retained');
select set_config('request.method','GET',true);
select set_config('storage.operation','storage.object.get_authenticated',true);
select is((select count(*)::int from storage.objects),2,'Authenticated download operation permits ownership reads');
select set_config('storage.operation','storage.object.sign',true);
select is((select count(*)::int from storage.objects),0,'Single signing denied');
select set_config('storage.operation','object.sign_many',true);
select is((select count(*)::int from storage.objects),0,'Batch signing denied');
select set_config('storage.operation','unknown.future.operation',true);
select is((select count(*)::int from storage.objects),0,'Unknown Storage API operation denied');
select set_config('storage.operation','',true);
select is((select count(*)::int from storage.objects),0,'Missing operation on API request fails closed');
select set_config('request.method','POST',true);
select lives_ok($$select public.reserve_progress_upload('f1111111-1111-4111-8111-111111111111/c.jpg')$$,'Normal reservation unchanged');
select set_config('storage.operation','storage.object.sign_upload_url',true);
select throws_ok($$insert into storage.objects(bucket_id,name) values('progress-photos','f1111111-1111-4111-8111-111111111111/c.jpg')$$,'42501',null,'Signed upload operation cannot use valid reservation');
select set_config('storage.operation','storage.object.upload',true);
select lives_ok($$insert into storage.objects(bucket_id,name) values('progress-photos','f1111111-1111-4111-8111-111111111111/c.jpg')$$,'Standard upload operation can use reservation');
select public.request_account_deletion('DELETE MY ACCOUNT');
select set_config('storage.operation','storage.object.get_authenticated',true);
select is((select count(*)::int from storage.objects),0,'Deleting actor cannot see any Storage object');
select is((select count(*)::int from public.progress_photos),0,'Deleting actor cannot see progress reference');
select is((select count(*)::int from public.food_photo_analyses),0,'Deleting actor cannot see food photo analysis');
select set_config('request.jwt.claim.sub','f2222222-2222-4222-8222-222222222222',true);
select is((select count(*)::int from storage.objects),1,'Other active actor unaffected');
select set_config('request.jwt.claim.sub','f5555555-5555-4555-8555-555555555555',true);
select is((select count(*)::int from storage.objects),0,'Old JWT without Auth user cannot read orphan');
reset role;
select * from finish();
rollback;

\endif
