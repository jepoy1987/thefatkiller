-- Run together with installer in a single rollback-only transaction. No actual Storage object,
-- HTTP request, Vault secret, provider call, schedule or production data is created.
do $test$
declare u uuid; f uuid; fixture uuid:=gen_random_uuid(); foreign_fixture uuid:=gen_random_uuid();
 future_fixture uuid:=gen_random_uuid(); n uuid:=gen_random_uuid(); n2 uuid:=gen_random_uuid(); n3 uuid:=gen_random_uuid();
 n_expired uuid:=gen_random_uuid(); n_other uuid:=gen_random_uuid(); t timestamptz:=date_trunc('second',clock_timestamp());
 path text; r jsonb; fence uuid; old_fence uuid;
begin
 select id into strict u from auth.users where lower(email)=current_setting('tfk_test.premium_email') and email_confirmed_at is not null;
 select id into strict f from auth.users where lower(email)=current_setting('tfk_test.free_email') and email_confirmed_at is not null;
 if u=f or not exists(select 1 from tfk_staging_photo_ops.config where singleton and enabled and approved_actor=u and approved_until>t+interval '5 minutes') then
   raise exception 'Expected existing approved synthetic scope';end if;
 if exists(select 1 from tfk_staging_photo_ops.storage_config) or exists(select 1 from tfk_staging_photo_ops.storage_permits)
  or exists(select 1 from storage.objects where bucket_id='food-analysis' and name like u::text||'/%')
  or exists(select 1 from public.food_photo_analyses where user_id=u and status<>'expired') then
   raise exception 'Nonempty fixture scope';end if;
 if exists(select 1 from unnest(array['anon','authenticated','authenticator','service_role']) as a(role_name)
 where has_schema_privilege(role_name,'tfk_staging_photo_ops','USAGE')
  or has_table_privilege(role_name,'tfk_staging_photo_ops.storage_config','SELECT')
  or has_table_privilege(role_name,'tfk_staging_photo_ops.storage_permits','SELECT')
  or has_function_privilege(role_name,'tfk_staging_photo_ops.enqueue_storage_fixture()','EXECUTE')) then raise exception 'Private schema grant';end if;
 if exists(select 1 from unnest(array['anon','authenticated','authenticator']) a(role_name)
 where has_function_privilege(role_name,'public.claim_scheduled_staging_photo_fixture(uuid,uuid,uuid,timestamptz)','EXECUTE')
 or has_function_privilege(role_name,'public.complete_scheduled_staging_photo_fixture(uuid,uuid,uuid,uuid,text)','EXECUTE')) then raise exception 'App role RPC grant';end if;
 if not has_function_privilege('service_role','public.claim_scheduled_staging_photo_fixture(uuid,uuid,uuid,timestamptz)','EXECUTE')
 or not has_function_privilege('service_role','public.complete_scheduled_staging_photo_fixture(uuid,uuid,uuid,uuid,text)','EXECUTE') then raise exception 'Service RPC unavailable';end if;
 path:=u::text||'/'||fixture::text||'-1.jpg';
 insert into tfk_staging_photo_ops.storage_config(approved_actor,approved_fixture,enabled,approved_until)
 values(u,fixture,false,t+interval '5 minutes');
 insert into public.food_photo_analyses(id,user_id,status,storage_path,expires_at,result_json,provider,model,error_code)
 values(fixture,u,'failed',path,t-interval '1 hour','{"synthetic":true}'::jsonb,'local_mock','fixture','cleanup_failed'),
       (foreign_fixture,f,'failed',null,t-interval '1 hour',null,null,null,null),
       (future_fixture,u,'failed',null,t+interval '1 hour',null,null,null,null);
 insert into tfk_staging_photo_ops.storage_permits(nonce,actor,fixture,issued_at,expires_at)
 values(n,u,fixture,t,t+interval '60 seconds'),(n2,u,fixture,t,t+interval '60 seconds'),
       (n3,u,fixture,t,t+interval '60 seconds'),(n_expired,u,fixture,t-interval '2 minutes',t-interval '1 minute'),
       (n_other,f,foreign_fixture,t,t+interval '60 seconds');
 if public.claim_scheduled_staging_photo_fixture(u,fixture,n,t)->>'result'<>'blocked' then raise exception 'Disabled scope claimed';end if;
 update tfk_staging_photo_ops.storage_config set enabled=true where singleton;
 if public.claim_scheduled_staging_photo_fixture(f,foreign_fixture,n_other,t)->>'result'<>'blocked'
 or public.claim_scheduled_staging_photo_fixture(u,future_fixture,n,t)->>'result'<>'blocked'
 or public.claim_scheduled_staging_photo_fixture(u,fixture,n_expired,t-interval '2 minutes')->>'result'<>'blocked'
 or public.claim_scheduled_staging_photo_fixture(u,fixture,gen_random_uuid(),t)->>'result'<>'blocked'
 then raise exception 'Wrong scope, stale or absent permit accepted';end if;
 -- The first claim models a retry of an already-removed object; no object was actually created.
 r:=public.claim_scheduled_staging_photo_fixture(u,fixture,n,t);
 if r->>'result'<>'claimed' or r->'row'->>'id'<>fixture::text or r->'row'->>'storage_path'<>path then raise exception 'Expected exact claim';end if;
 fence:=(r->'row'->>'cleanup_claim')::uuid;old_fence:=fence;
 if public.claim_scheduled_staging_photo_fixture(u,fixture,n,t)->>'result'<>'blocked'
 or public.claim_scheduled_staging_photo_fixture(u,fixture,n2,t)->>'result'<>'blocked' then
   raise exception 'Replay or live lease accepted';end if;
 if public.complete_scheduled_staging_photo_fixture(u,fixture,n2,fence,path)
 or public.complete_scheduled_staging_photo_fixture(u,fixture,n,gen_random_uuid(),path)
 or public.complete_scheduled_staging_photo_fixture(u,fixture,n,fence,'wrong.jpg')
 or public.complete_scheduled_staging_photo_fixture(f,foreign_fixture,n,fence,path) then raise exception 'Wrong ack accepted';end if;
 -- Simulate lease expiry and a NEW one-use permit; no deletion or actual HTTP request.
 update public.food_photo_analyses set cleanup_lease_until=t-interval '1 second' where id=fixture and user_id=u;
 r:=public.claim_scheduled_staging_photo_fixture(u,fixture,n3,t);
 if r->>'result'<>'claimed' or (r->'row'->>'cleanup_claim')::uuid=old_fence then raise exception 'Lease retry failed';end if;
 fence:=(r->'row'->>'cleanup_claim')::uuid;
 if public.complete_scheduled_staging_photo_fixture(u,fixture,n,old_fence,path)
 or public.complete_scheduled_staging_photo_fixture(u,fixture,n,fence,path) then raise exception 'Old permit/fence ack accepted';end if;
 if not public.complete_scheduled_staging_photo_fixture(u,fixture,n3,fence,path) then raise exception 'Correct ack failed';end if;
 if public.complete_scheduled_staging_photo_fixture(u,fixture,n3,fence,path) then raise exception 'Ack replay accepted';end if;
 -- New permit after completion must be count-only empty, not reclaim tombstone.
 n:=gen_random_uuid();
 insert into tfk_staging_photo_ops.storage_permits(nonce,actor,fixture,issued_at,expires_at) values(n,u,fixture,t,t+interval '60 seconds');
 if public.claim_scheduled_staging_photo_fixture(u,fixture,n,t)->>'result'<>'empty' then raise exception 'Tombstone was not idempotent';end if;
 if not exists(select 1 from public.food_photo_analyses where id=fixture and status='expired' and storage_path is null
  and result_json is null and provider is null and model is null and error_code is null and cleanup_claim is null and cleanup_lease_until is null)
 or not exists(select 1 from public.food_photo_analyses where id=foreign_fixture and status='failed' and cleanup_claim is null)
 or not exists(select 1 from public.food_photo_analyses where id=future_fixture and status='failed' and cleanup_claim is null)
 then raise exception 'Tombstone or untouched fixture assertion failed';end if;
 update tfk_staging_photo_ops.storage_config set approved_until=t-interval '1 second' where singleton;
 if tfk_staging_photo_ops.storage_scope_ok(u,fixture) then raise exception 'Expired scope allowed';end if;
end $test$;
select true as one_use_permit_rollback_assertions_passed;
