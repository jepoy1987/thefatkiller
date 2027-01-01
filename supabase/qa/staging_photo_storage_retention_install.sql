-- TFH STAGING ONLY. Never put this in supabase/migrations or apply to production.
-- Operator must separately approve fixture, credentials, deployment, and schedule.
-- No schedule, HTTP invocation, secret creation, or Storage deletion at installation.
create table tfk_staging_photo_ops.storage_config (
 singleton boolean primary key default true check(singleton),
 approved_actor uuid not null, approved_fixture uuid not null,
 enabled boolean not null default false,
 approved_until timestamptz not null check(approved_until<='2027-01-04T01:00:00Z'::timestamptz)
);
create table tfk_staging_photo_ops.storage_permits (
 nonce uuid primary key, actor uuid not null, fixture uuid not null,
 issued_at timestamptz not null, expires_at timestamptz not null,
 consumed_at timestamptz, outcome text not null default 'issued'
 check(outcome in ('issued','claimed','empty','blocked','cleared')),
 request_id bigint, claim_id uuid,
 check(expires_at>issued_at and expires_at<=issued_at+interval '60 seconds')
);
alter table tfk_staging_photo_ops.storage_config enable row level security;
alter table tfk_staging_photo_ops.storage_permits enable row level security;
revoke all on table tfk_staging_photo_ops.storage_config,tfk_staging_photo_ops.storage_permits
 from public,anon,authenticated,service_role,authenticator;

-- Never return identity, rows, or secrets from this internal guard.
create function tfk_staging_photo_ops.storage_scope_ok(p_actor uuid,p_fixture uuid) returns boolean
language sql security invoker set search_path='' as $$
 select exists(select 1 from tfk_staging_photo_ops.storage_config c
 join tfk_staging_photo_ops.config m on m.singleton
 join auth.users u on u.id=c.approved_actor
 where c.singleton and c.enabled and m.enabled
 and c.approved_actor=p_actor and c.approved_fixture=p_fixture
 and m.approved_actor=c.approved_actor
 and c.approved_until<=m.approved_until
 and c.approved_until>clock_timestamp()
 and u.email_confirmed_at is not null and (u.banned_until is null or u.banned_until<clock_timestamp())
 and lower(u.email) like '%+tfk-premium@%')
 and exists(select 1 from storage.buckets b where b.id='food-analysis' and not b.public and b.versioning_status::text='DISABLED');
$$;
revoke all on function tfk_staging_photo_ops.storage_scope_ok(uuid,uuid) from public,anon,authenticated,service_role,authenticator;

-- REST RPCs exist solely for the staging Edge function's existing privileged server client.
-- Both require the privately configured fixture, approved actor, enabled window, exact path,
-- and server-generated one-use permit. App roles cannot execute them.
create function public.claim_scheduled_staging_photo_fixture(p_actor uuid,p_fixture uuid,p_nonce uuid,p_issued_at timestamptz)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a public.food_photo_analyses%rowtype; expected text; t timestamptz:=clock_timestamp();
begin
 if not tfk_staging_photo_ops.storage_scope_ok(p_actor,p_fixture) then return jsonb_build_object('result','blocked');end if;
 if p_issued_at is null or p_nonce is null or p_issued_at<t-interval '60 seconds' or p_issued_at>t+interval '5 seconds' then
   return jsonb_build_object('result','blocked');end if;
 -- Consume before any row claim; a queued signature can never authorize two claims.
 update tfk_staging_photo_ops.storage_permits set consumed_at=t,outcome='blocked'
 where nonce=p_nonce and actor=p_actor and fixture=p_fixture and issued_at=p_issued_at
  and expires_at>t and consumed_at is null and outcome='issued';
 if not found then return jsonb_build_object('result','blocked');end if;
 expected:=p_actor::text||'/'||p_fixture::text||'-1.jpg';
 select * into a from public.food_photo_analyses where id=p_fixture and user_id=p_actor for update skip locked;
 if not found or a.expires_at>t or coalesce(cardinality(a.confirmed_log_ids),0)<>0 or a.attempts<>1
   or exists(select 1 from storage.objects o where o.bucket_id='food-analysis'
    and o.name like p_actor::text||'/'||p_fixture::text||'-%' and o.name<>expected) then
  return jsonb_build_object('result','blocked');end if;
 if a.status='expired' and a.storage_path is null and a.result_json is null and a.provider is null
 and a.model is null and a.error_code is null and a.cleanup_claim is null and a.cleanup_lease_until is null
 and not exists(select 1 from storage.objects where bucket_id='food-analysis' and name=expected) then
   update tfk_staging_photo_ops.storage_permits set outcome='empty' where nonce=p_nonce;
   return jsonb_build_object('result','empty');
 end if;
 -- Only the deliberately provisioned, failed, expired JPEG fixture, not real or confirmed rows.
 if a.status<>'failed' or a.storage_path is distinct from expected or
    (a.cleanup_lease_until is not null and a.cleanup_lease_until>t) then
  return jsonb_build_object('result','blocked');end if;
 update public.food_photo_analyses set cleanup_claim=gen_random_uuid(),cleanup_lease_until=t+interval '5 minutes'
 where id=p_fixture and user_id=p_actor returning * into a;
 update tfk_staging_photo_ops.storage_permits set outcome='claimed',claim_id=a.cleanup_claim where nonce=p_nonce;
 return jsonb_build_object('result','claimed','row',jsonb_build_object('id',a.id,'user_id',a.user_id,
  'attempts',a.attempts,'storage_path',a.storage_path,'cleanup_claim',a.cleanup_claim,
  'expires_at',a.expires_at,'cleanup_lease_until',a.cleanup_lease_until));
end $$;

create function public.complete_scheduled_staging_photo_fixture(p_actor uuid,p_fixture uuid,p_nonce uuid,p_claim uuid,p_path text)
returns boolean language plpgsql security definer set search_path='' as $$
declare expected text:=p_actor::text||'/'||p_fixture::text||'-1.jpg';
begin
 if not tfk_staging_photo_ops.storage_scope_ok(p_actor,p_fixture) or p_path is distinct from expected
  or not exists(select 1 from tfk_staging_photo_ops.storage_permits where nonce=p_nonce and actor=p_actor
    and fixture=p_fixture and consumed_at is not null and outcome='claimed' and claim_id=p_claim)
  or exists(select 1 from storage.objects where bucket_id='food-analysis' and name like p_actor::text||'/'||p_fixture::text||'-%')
 then return false;end if;
 -- Actual Storage API deletion must have occurred before metadata is cleared.
 update public.food_photo_analyses set status='expired',storage_path=null,result_json=null,
   provider=null,model=null,error_code=null,cleanup_claim=null,cleanup_lease_until=null
 where id=p_fixture and user_id=p_actor and status='failed' and attempts=1
   and storage_path=expected and cleanup_claim=p_claim and cleanup_lease_until>clock_timestamp()
   and expires_at<=clock_timestamp() and coalesce(cardinality(confirmed_log_ids),0)=0;
 if not found then return false;end if;
 update tfk_staging_photo_ops.storage_permits set outcome='cleared' where nonce=p_nonce;
 return true;
end $$;
revoke all on function public.claim_scheduled_staging_photo_fixture(uuid,uuid,uuid,timestamptz),
 public.complete_scheduled_staging_photo_fixture(uuid,uuid,uuid,uuid,text) from public,anon,authenticated,service_role,authenticator;
grant execute on function public.claim_scheduled_staging_photo_fixture(uuid,uuid,uuid,timestamptz),
 public.complete_scheduled_staging_photo_fixture(uuid,uuid,uuid,uuid,text) to service_role;

-- Deferred operator-only scheduler. The queue receives a public anon JWT (never service_role)
-- and a one-use expiring signature, not the HMAC key, reusable secret, Storage path or actor.
-- A request's result is independently verified by its private permit state and tombstone,
-- never by trusting the managed pg_net response table. Installation does NOT invoke it.
create function tfk_staging_photo_ops.enqueue_storage_fixture() returns void
language plpgsql security invoker set search_path='' as $$
declare c tfk_staging_photo_ops.storage_config%rowtype; t timestamptz; v_nonce uuid;
 issued text; msg text; sig text; hmac_key text; anon_jwt text; payload text; claims jsonb; rid bigint;
begin
 if current_user<>'postgres' then raise insufficient_privilege;end if;
 if not pg_try_advisory_xact_lock(hashtextextended('tfk_staging_photo_ops.enqueue_storage_fixture',0)) then
   raise exception 'staging storage enqueue overlap';end if;
 select * into c from tfk_staging_photo_ops.storage_config where singleton;
 if not found or not c.enabled or c.approved_until<=clock_timestamp()+interval '100 seconds'
   or not tfk_staging_photo_ops.storage_scope_ok(c.approved_actor,c.approved_fixture) then return;end if;
 if exists(select 1 from tfk_staging_photo_ops.storage_permits where issued_at>clock_timestamp()-interval '60 seconds') then
   raise exception 'staging storage permit already issued';end if;
 -- These exact credentials must be created using the owner-only Vault and Edge-secret UI.
 select decrypted_secret into strict hmac_key from vault.decrypted_secrets where name='tfk_staging_storage_permit_hmac';
 select decrypted_secret into strict anon_jwt from vault.decrypted_secrets where name='tfk_staging_storage_public_anon_jwt';
 if hmac_key !~ '^[0-9a-f]{64}$' or anon_jwt !~ '^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$' then
   raise exception 'staging storage credentials invalid';end if;
 payload:=translate(split_part(anon_jwt,'.',2),'-_','+/');
 claims:=convert_from(decode(payload||repeat('=',(4-length(payload)%4)%4),'base64'),'UTF8')::jsonb;
 if claims->>'role' is distinct from 'anon' or claims->>'ref' is distinct from 'nxppfepdgvevlmthzacc' then
  raise exception 'expected staging public anon JWT';end if;
 t:=date_trunc('second',clock_timestamp());v_nonce:=gen_random_uuid();
 issued:=extract(epoch from t)::bigint::text;
 msg:='tfk-storage-retention-v1:nxppfepdgvevlmthzacc:tfk-staging-photo-scheduled:'||issued||':'||v_nonce::text;
 sig:=encode(extensions.hmac(convert_to(msg,'UTF8'),decode(hmac_key,'hex'),'sha256'),'hex');
 insert into tfk_staging_photo_ops.storage_permits(nonce,actor,fixture,issued_at,expires_at)
  values(v_nonce,c.approved_actor,c.approved_fixture,t,t+interval '60 seconds');
 select net.http_post(url:='https://nxppfepdgvevlmthzacc.supabase.co/functions/v1/tfk-staging-photo-scheduled',
  headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||anon_jwt,
    'x-tfk-issued-at',issued,'x-tfk-nonce',v_nonce::text,'x-tfk-signature',sig),
  body:='{}'::jsonb,timeout_milliseconds:=40000) into rid;
 update tfk_staging_photo_ops.storage_permits p set request_id=rid where p.nonce=v_nonce;
exception when others then
 -- Never put Vault contents, headers, signature, path or raw SQL error into cron logs.
 raise exception 'staging storage enqueue failed';
end $$;
revoke all on function tfk_staging_photo_ops.enqueue_storage_fixture() from public,anon,authenticated,service_role,authenticator;
