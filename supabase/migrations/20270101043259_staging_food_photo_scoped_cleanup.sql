-- Owner-maintenance staging QA preparation; do not apply to production without review.
-- Keep the global production worker untouched. The staging-specific service
-- functions require an explicit synthetic Premium alias and return only the
-- minimum metadata needed for deletion. No Storage objects are deleted in SQL.
create function public.claim_staging_food_photo_cleanup(p_user_id uuid,p_limit integer default 20)
returns table(id uuid,user_id uuid,attempts integer,storage_path text,cleanup_claim uuid,expires_at timestamptz)
language plpgsql security definer set search_path='' as $$
begin
 if p_limit is null or p_limit not between 1 and 20 then
   raise exception 'Invalid staging batch size' using errcode='22023';
 end if;
 if p_user_id is null or not exists(select 1 from auth.users u where u.id=p_user_id
   and u.email_confirmed_at is not null and lower(u.email) like '%+tfk-premium@%') then
   raise exception 'Synthetic staging scope unavailable' using errcode='42501';
 end if;
 return query with candidates as (
   select a.id from public.food_photo_analyses a
   where a.user_id=p_user_id and a.expires_at<=clock_timestamp()
     and (a.status<>'expired' or a.storage_path is not null)
     and (a.cleanup_lease_until is null or a.cleanup_lease_until<=clock_timestamp())
   order by coalesce(a.cleanup_lease_until,a.expires_at),a.id
   limit p_limit for update skip locked
 ) update public.food_photo_analyses a
   set cleanup_claim=gen_random_uuid(),cleanup_lease_until=clock_timestamp()+interval '5 minutes'
   from candidates c where a.id=c.id
   returning a.id,a.user_id,a.attempts,a.storage_path,a.cleanup_claim,a.expires_at;
end $$;

create function public.complete_staging_food_photo_cleanup(p_id uuid,p_user_id uuid,p_claim uuid,p_path text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 if p_user_id is null or not exists(select 1 from auth.users u where u.id=p_user_id
   and u.email_confirmed_at is not null and lower(u.email) like '%+tfk-premium@%') then return false; end if;
 update public.food_photo_analyses a
   set status='expired',storage_path=null,result_json=null,error_code=null,
       provider=null,model=null,cleanup_claim=null,cleanup_lease_until=null
   where a.id=p_id and a.user_id=p_user_id and a.cleanup_claim=p_claim
     and a.cleanup_lease_until>clock_timestamp() and a.expires_at<=clock_timestamp()
     and a.storage_path is not distinct from p_path
     and (p_path is null or p_path=a.user_id::text||'/'||a.id::text||'-'||a.attempts::text||'.jpg');
 return found;
end $$;

revoke all on function public.claim_staging_food_photo_cleanup(uuid,integer),
 public.complete_staging_food_photo_cleanup(uuid,uuid,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.claim_staging_food_photo_cleanup(uuid,integer),
 public.complete_staging_food_photo_cleanup(uuid,uuid,uuid,text) to service_role;
