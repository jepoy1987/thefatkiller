-- Run only on the independently verified authoritative database, under an
-- approved recovery write freeze. This is a bounded read-only snapshot, NOT
-- a migration or a query to run on the historical recovery clone.
begin transaction isolation level repeatable read read only;
set local timezone = 'UTC';
set local statement_timeout = '30s';
with active as materialized (
  select u.id from auth.users u
  where u.deleted_at is null and not exists (select 1 from private.account_deletions d where d.user_id=u.id)
  order by u.id limit 10001
), objects as materialized (
  select 'progress-photos'::text bucket, p.storage_path path,
         p.user_id application_owner_id, 'progress_photos'::text source_table,
         p.id source_id, p.created_at source_created_at,
         null::text food_status, null::timestamptz food_expires_at,
         o.id::text storage_id, o.updated_at storage_updated_at
  from public.progress_photos p
  join active a on a.id=p.user_id
  join storage.objects o on o.bucket_id='progress-photos' and o.name=p.storage_path
  where split_part(p.storage_path,'/',1)=p.user_id::text
  union all
  select 'food-analysis', f.storage_path, f.user_id, 'food_photo_analyses',
         f.id, f.created_at, f.status, f.expires_at, o.id::text, o.updated_at
  from public.food_photo_analyses f
  join active a on a.id=f.user_id
  join storage.objects o on o.bucket_id='food-analysis' and o.name=f.storage_path
  where f.status in ('pending','failed') and f.expires_at > statement_timestamp()
    and f.storage_path=f.user_id::text||'/'||f.id::text||'-'||f.attempts::text||'.jpg'
  order by bucket,path limit 10001
)
select jsonb_build_object(
  'observed_at', statement_timestamp(),
  'active_accounts', coalesce((select jsonb_agg(id order by id) from active),'[]'::jsonb),
  'media', coalesce((select jsonb_agg(to_jsonb(o) order by bucket,path) from objects o),'[]'::jsonb)
);
commit;
