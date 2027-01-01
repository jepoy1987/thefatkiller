-- TFH Staging only. Replace placeholders with approved synthetic UUIDs.
-- Never run against customer accounts. All mutations are rollback-only.
-- No actual Storage objects or provider requests are created.
begin;
set local tfk_test.premium='00000000-0000-4000-8000-000000000001';
set local tfk_test.free='00000000-0000-4000-8000-000000000002';
do $qa$
declare
 u uuid:=current_setting('tfk_test.premium')::uuid;
 f uuid:=current_setting('tfk_test.free')::uuid;
 e uuid:=gen_random_uuid();
 n uuid:=gen_random_uuid();
 other uuid:=gen_random_uuid();
begin
 if u=f or not exists(select 1 from auth.users where id=u and lower(email) like '%+tfk-premium@%' and email_confirmed_at is not null)
  or not exists(select 1 from auth.users where id=f and lower(email) like '%+tfk-free@%') then
  raise exception 'Expected approved synthetic aliases';
 end if;
 if exists(select 1 from public.food_photo_analyses where user_id=u and expires_at<=clock_timestamp()
   and (status<>'expired' or storage_path is not null) and (cleanup_lease_until is null or cleanup_lease_until<=clock_timestamp())) then
   raise exception 'Existing eligible synthetic record; stop rather than claim it';
 end if;
 if (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
   where n.nspname='public' and p.proname in ('claim_staging_food_photo_cleanup','complete_staging_food_photo_cleanup')
     and p.prosecdef and coalesce('search_path=""'=any(p.proconfig),false)
     and has_function_privilege('service_role',p.oid,'EXECUTE')
     and not has_function_privilege('anon',p.oid,'EXECUTE')
     and not has_function_privilege('authenticated',p.oid,'EXECUTE'))<>2 then
   raise exception 'Unexpected service function grants';
 end if;
 perform set_config('tfk_test.expired_id',e::text,true);
 perform set_config('tfk_test.future_id',n::text,true);
 perform set_config('tfk_test.other_id',other::text,true);
 insert into public.food_photo_analyses(id,user_id,status,storage_path,expires_at,result_json,provider,model,error_code)
 values(e,u,'failed',u::text||'/'||e::text||'-1.jpg',clock_timestamp()-interval '1 hour','{"synthetic":true}'::jsonb,'local_mock','fixture','cleanup_failed'),
 (n,u,'pending',null,clock_timestamp()+interval '1 hour',null,null,null,null),
 (other,f,'failed',null,clock_timestamp()-interval '1 hour',null,null,null,null);
end $qa$;
set local role anon;
do $qa$ begin
 begin
  perform public.claim_staging_food_photo_cleanup(current_setting('tfk_test.premium')::uuid,1);
  raise exception 'Anonymous unexpectedly permitted';
 exception when insufficient_privilege then null;
 end;
end $qa$;
reset role;
set local role authenticated;
do $qa$ begin
 begin
  perform public.claim_staging_food_photo_cleanup(current_setting('tfk_test.premium')::uuid,1);
  raise exception 'Authenticated unexpectedly permitted';
 exception when insufficient_privilege then null;
 end;
end $qa$;
reset role;
set local role service_role;
do $qa$
declare
 u uuid:=current_setting('tfk_test.premium')::uuid;
 f uuid:=current_setting('tfk_test.free')::uuid;
 e uuid:=current_setting('tfk_test.expired_id')::uuid;
 rec record;
 old_claim uuid;
begin
 begin
  perform public.claim_staging_food_photo_cleanup(f,20);
  raise exception 'Non-Premium alias unexpectedly permitted';
 exception when insufficient_privilege then null;
 end;
 begin
  perform public.claim_staging_food_photo_cleanup(u,21);
  raise exception 'Unbounded batch unexpectedly permitted';
 exception when sqlstate '22023' then null;
 end;
 select * into strict rec from public.claim_staging_food_photo_cleanup(u,20);
 if rec.id<>e or rec.user_id<>u or rec.attempts<>1 or rec.cleanup_claim is null or rec.expires_at>clock_timestamp() then
   raise exception 'Wrong scoped claim';
 end if;
 old_claim:=rec.cleanup_claim;
 perform set_config('tfk_test.old_claim',old_claim::text,true);
 if exists(select 1 from public.claim_staging_food_photo_cleanup(u,20)) then raise exception 'Active lease double-claimed'; end if;
 if public.complete_staging_food_photo_cleanup(e,f,old_claim,rec.storage_path) then raise exception 'Wrong user completed'; end if;
 if public.complete_staging_food_photo_cleanup(e,u,gen_random_uuid(),rec.storage_path) then raise exception 'Wrong fence completed'; end if;
 if public.complete_staging_food_photo_cleanup(e,u,old_claim,'wrong.jpg') then raise exception 'Wrong path completed'; end if;
end $qa$;
reset role;
-- Expire only the fixture lease; actual worker never changes it manually.
update public.food_photo_analyses set cleanup_lease_until=clock_timestamp()-interval '1 second'
 where id=current_setting('tfk_test.expired_id')::uuid and user_id=current_setting('tfk_test.premium')::uuid;
set local role service_role;
do $qa$
declare
 u uuid:=current_setting('tfk_test.premium')::uuid;
 e uuid:=current_setting('tfk_test.expired_id')::uuid;
 old_claim uuid:=current_setting('tfk_test.old_claim')::uuid;
 path text:=u::text||'/'||e::text||'-1.jpg';
 rec record;
begin
 if public.complete_staging_food_photo_cleanup(e,u,old_claim,path) then raise exception 'Expired lease completed'; end if;
 select * into strict rec from public.claim_staging_food_photo_cleanup(u,20);
 if rec.id<>e or rec.cleanup_claim=old_claim then raise exception 'Expired lease not safely reclaimed'; end if;
 if public.complete_staging_food_photo_cleanup(e,u,old_claim,path) then raise exception 'Stale fence completed'; end if;
 -- This models the acknowledgement after idempotent Storage removal. No actual upload exists.
 if not public.complete_staging_food_photo_cleanup(e,u,rec.cleanup_claim,path) then raise exception 'Matching acknowledgement failed'; end if;
 if public.complete_staging_food_photo_cleanup(e,u,rec.cleanup_claim,path) then raise exception 'Duplicate acknowledgement accepted'; end if;
 if exists(select 1 from public.claim_staging_food_photo_cleanup(u,20)) then raise exception 'Completed or unexpired reclaimed'; end if;
end $qa$;
reset role;
do $qa$ begin
 if not exists(select 1 from public.food_photo_analyses where id=current_setting('tfk_test.expired_id')::uuid
   and user_id=current_setting('tfk_test.premium')::uuid and status='expired' and storage_path is null
   and result_json is null and error_code is null and provider is null and model is null and cleanup_claim is null and cleanup_lease_until is null) then
   raise exception 'Expired metadata not cleared';
 end if;
 if not exists(select 1 from public.food_photo_analyses where id=current_setting('tfk_test.future_id')::uuid
  and user_id=current_setting('tfk_test.premium')::uuid and status='pending' and cleanup_claim is null) then
   raise exception 'Future fixture changed';
 end if;
 if not exists(select 1 from public.food_photo_analyses where id=current_setting('tfk_test.other_id')::uuid
  and user_id=current_setting('tfk_test.free')::uuid and status='failed' and cleanup_claim is null) then
   raise exception 'Unapproved fixture changed';
 end if;
end $qa$;
select true as scoped_retention_assertions_passed,true as rollback_required;
rollback;
