-- Run in one transaction with the installer or already-installed staging objects.
-- Operator provides approved synthetic actor UUIDs via SET LOCAL tfk_test.*.
-- No actual Storage objects, no HTTP requests, no provider calls.
do $qa$
declare
 u uuid:=current_setting('tfk_test.premium')::uuid;
 f uuid:=current_setting('tfk_test.free')::uuid;
 image_free uuid:=gen_random_uuid();
 blocked uuid:=gen_random_uuid();
 future_id uuid:=gen_random_uuid();
 leased uuid:=gen_random_uuid();
 other_id uuid:=gen_random_uuid();
 h tfk_staging_photo_ops.health%rowtype;
begin
 if u=f or not exists(select 1 from auth.users where id=u and lower(email) like '%+tfk-premium@%' and email_confirmed_at is not null)
   or not exists(select 1 from auth.users where id=f and lower(email) like '%+tfk-free@%' and email_confirmed_at is not null) then
  raise exception 'Expected approved synthetic aliases';
 end if;
 if exists(select 1 from tfk_staging_photo_ops.config) or exists(select 1 from tfk_staging_photo_ops.health)
    or exists(select 1 from public.food_photo_analyses a where a.user_id=u and a.expires_at<=now()
      and (a.status<>'expired' or a.storage_path is not null or a.result_json is not null or a.provider is not null
      or a.model is not null or a.error_code is not null or a.cleanup_claim is not null or a.cleanup_lease_until is not null))
    or exists(select 1 from storage.objects where bucket_id='food-analysis' and name like u::text||'/%') then
  raise exception 'Nonempty test scope; stop';
 end if;
 if exists(select 1 from unnest(array['anon','authenticated','service_role']) as role_name
     where has_schema_privilege(role_name,'tfk_staging_photo_ops','USAGE') or has_function_privilege(role_name,'tfk_staging_photo_ops.sweep()','EXECUTE')
       or has_table_privilege(role_name,'tfk_staging_photo_ops.config','SELECT') or has_table_privilege(role_name,'tfk_staging_photo_ops.health','SELECT')) then
  raise exception 'Unexpected app-role access';
 end if;
 if (select prosecdef from pg_proc where oid='tfk_staging_photo_ops.sweep()'::regprocedure) then
  raise exception 'Unexpected SECURITY DEFINER';
 end if;
 insert into tfk_staging_photo_ops.config(approved_actor,enabled,approved_until) values(u,false,now()+interval '1 hour');
 insert into public.food_photo_analyses(id,user_id,status,storage_path,expires_at,result_json,provider,model,error_code)
 values(image_free,u,'failed',null,now()-interval '1 hour','{"synthetic":true}'::jsonb,'local_mock','fixture','provider_failed'),
       (blocked,u,'failed',u::text||'/'||blocked::text||'-1.jpg',now()-interval '1 hour',null,'local_mock','fixture','cleanup_failed'),
       (future_id,u,'failed',null,now()+interval '1 hour',null,'local_mock','fixture','provider_failed'),
       (leased,u,'failed',null,now()-interval '1 hour',null,'local_mock','fixture','provider_failed'),
       (other_id,f,'failed',null,now()-interval '1 hour',null,'local_mock','fixture','provider_failed');
 update public.food_photo_analyses set cleanup_claim=gen_random_uuid(),cleanup_lease_until=now()+interval '5 minutes' where id=leased;
 perform tfk_staging_photo_ops.sweep();
 select * into strict h from tfk_staging_photo_ops.health where singleton;
 if h.outcome<>'disabled' or h.cleared<>0 then raise exception 'Disabled guard failed'; end if;
 if (select status from public.food_photo_analyses where id=image_free)<>'failed' then raise exception 'Disabled row changed'; end if;
 update tfk_staging_photo_ops.config set enabled=true where singleton;
 perform tfk_staging_photo_ops.sweep();
 select * into strict h from tfk_staging_photo_ops.health where singleton;
 if h.outcome<>'blocked' or h.examined<>3 or h.cleared<>1 or h.remaining<>2 or h.storage_backlog<>0 or h.total_runs<>2 then
  raise exception 'Unexpected cleared/blocked counters'; end if;
 if not exists(select 1 from public.food_photo_analyses where id=image_free and status='expired' and result_json is null
   and provider is null and model is null and error_code is null and attempts=1) then raise exception 'Metadata scrub failed'; end if;
 if (select count(*) from public.food_photo_analyses where id in (blocked,future_id,leased,other_id)
    and status='failed' and provider='local_mock')<>4 then raise exception 'Out-of-scope row changed'; end if;
 perform tfk_staging_photo_ops.sweep();
 select * into strict h from tfk_staging_photo_ops.health where singleton;
 if h.cleared<>0 or h.remaining<>2 or h.total_runs<>3 then raise exception 'Idempotence failed'; end if;
 update tfk_staging_photo_ops.config set approved_actor=f where singleton;
 perform tfk_staging_photo_ops.sweep();
 if (select outcome from tfk_staging_photo_ops.health where singleton)<>'scope_invalid' then raise exception 'Invalid actor allowed'; end if;
 update tfk_staging_photo_ops.config set approved_actor=u,approved_until=now()-interval '1 second' where singleton;
 perform tfk_staging_photo_ops.sweep();
 if (select outcome from tfk_staging_photo_ops.health where singleton)<>'disabled' then raise exception 'Expiry guard failed'; end if;
end $qa$;
select true as rollback_assertions_passed;
