-- Owner-maintenance, TFH Staging only. Never include in a production migration.
-- No pg_net, HTTP, secrets, Storage deletion, provider call, or schema grants to app roles.
create schema tfk_staging_photo_ops;
revoke all on schema tfk_staging_photo_ops from public, anon, authenticated, service_role;

create table tfk_staging_photo_ops.config (
  singleton boolean primary key default true check(singleton),
  approved_actor uuid not null,
  enabled boolean not null default false,
  approved_until timestamptz not null
);
create table tfk_staging_photo_ops.health (
  singleton boolean primary key default true check(singleton),
  last_run_at timestamptz not null,
  outcome text not null check(outcome in ('ok','blocked','disabled','scope_invalid','failure')),
  examined integer not null check(examined>=0),
  cleared integer not null check(cleared>=0),
  remaining integer not null check(remaining>=0),
  storage_backlog integer not null check(storage_backlog>=0),
  total_runs bigint not null default 1
);
alter table tfk_staging_photo_ops.config enable row level security;
alter table tfk_staging_photo_ops.health enable row level security;
revoke all on table tfk_staging_photo_ops.config,tfk_staging_photo_ops.health
  from public,anon,authenticated,service_role;

create function tfk_staging_photo_ops.sweep() returns void
language plpgsql security invoker set search_path='' as $$
declare
  cfg tfk_staging_photo_ops.config%rowtype;
  stamp timestamptz := clock_timestamp();
  n_examined integer:=0;
  n_cleared integer:=0;
  n_remaining integer:=0;
  n_storage integer:=0;
  result text:='disabled';
begin
  if current_user <> 'postgres' then raise insufficient_privilege; end if;
  -- Avoid overlapping metadata sweeps. The normal runner has its own row lease;
  -- never claim or alter any leased row. No request-supplied identifiers.
  if not pg_try_advisory_xact_lock(hashtextextended('tfk_staging_photo_ops.sweep',0)) then
    raise exception 'staging photo sweep overlap';
  end if;
  select * into cfg from tfk_staging_photo_ops.config where singleton;
  if not found or not cfg.enabled or cfg.approved_until<=stamp then
    result:='disabled';
  elsif not exists(select 1 from auth.users where id=cfg.approved_actor
      and email_confirmed_at is not null and (banned_until is null or banned_until<stamp)
      and lower(email) like '%+tfk-premium@%') then
    result:='scope_invalid';
  else
    -- A caught failure rolls back the entire nested write block, never partial cleanup.
    begin
      select count(*)::int into n_examined from public.food_photo_analyses a
       where a.user_id=cfg.approved_actor and a.expires_at<=stamp
        and (a.status<>'expired' or a.storage_path is not null or a.result_json is not null
          or a.provider is not null or a.model is not null or a.error_code is not null
          or a.cleanup_claim is not null or a.cleanup_lease_until is not null);
      with candidates as (
        select a.id from public.food_photo_analyses a
        where a.user_id=cfg.approved_actor and a.expires_at<=stamp
          and a.status in ('completed','failed') and a.storage_path is null
          and a.cleanup_claim is null and a.cleanup_lease_until is null
          and coalesce(cardinality(a.confirmed_log_ids),0)=0
          and not exists(select 1 from storage.objects o where o.bucket_id='food-analysis'
            and o.name like a.user_id::text||'/'||a.id::text||'-%')
        order by a.expires_at,a.id limit 10 for update of a skip locked
      )
      update public.food_photo_analyses a set status='expired', result_json=null,
        provider=null, model=null, error_code=null
      from candidates c where a.id=c.id and a.user_id=cfg.approved_actor;
      get diagnostics n_cleared=row_count;
      select count(*)::int into n_remaining from public.food_photo_analyses a
       where a.user_id=cfg.approved_actor and a.expires_at<=stamp
        and (a.status<>'expired' or a.storage_path is not null or a.result_json is not null
          or a.provider is not null or a.model is not null or a.error_code is not null
          or a.cleanup_claim is not null or a.cleanup_lease_until is not null);
      -- Counts only. Orphans older than five minutes and expired-row objects
      -- must go through the approved Storage API runner, never SQL deletion.
      select count(*)::int into n_storage from storage.objects o
       where o.bucket_id='food-analysis' and o.name like cfg.approved_actor::text||'/%'
         and (exists(select 1 from public.food_photo_analyses a
           where a.user_id=cfg.approved_actor and a.expires_at<=stamp
             and o.name like a.user_id::text||'/'||a.id::text||'-%')
           or (o.created_at<stamp-interval '5 minutes' and not exists(
              select 1 from public.food_photo_analyses a where a.user_id=cfg.approved_actor
               and o.name like a.user_id::text||'/'||a.id::text||'-%')));
      result:=case when n_remaining>0 or n_storage>0 then 'blocked' else 'ok' end;
    exception when others then
      -- No raw exception, row payload, identifier, or credential in heartbeat.
      result:='failure'; n_examined:=0; n_cleared:=0; n_remaining:=0; n_storage:=0;
    end;
  end if;
  insert into tfk_staging_photo_ops.health as h(singleton,last_run_at,outcome,examined,cleared,remaining,storage_backlog,total_runs)
    values(true,stamp,result,n_examined,n_cleared,n_remaining,n_storage,1)
    on conflict(singleton) do update set last_run_at=excluded.last_run_at,outcome=excluded.outcome,
      examined=excluded.examined,cleared=excluded.cleared,remaining=excluded.remaining,
      storage_backlog=excluded.storage_backlog,total_runs=h.total_runs+1;
end $$;
revoke all on function tfk_staging_photo_ops.sweep() from public,anon,authenticated,service_role;
-- Do not schedule automatically; owner operator inserts approved synthetic
-- identity + time window privately after rollback and grants tests.
