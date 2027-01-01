-- Private member media: revoke fresh reads as soon as deletion is committed.
-- No locks on reads; the existing write fence and service-role cleanup stay intact.
-- Private fixed-identity boolean only: never expose queue rows or accept a target ID.
create function private.member_media_account_active()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (select auth.uid()) is not null
    and exists (select 1 from auth.users u where u.id = (select auth.uid()))
    and not exists (
      select 1 from private.account_deletions d where d.user_id = (select auth.uid())
    )
$$;
revoke all on function private.member_media_account_active() from public, anon, authenticated;
grant execute on function private.member_media_account_active() to authenticated;

create policy member_media_active_read on storage.objects
as restrictive for select to authenticated
using (
  bucket_id not in ('progress-photos', 'food-analysis')
  or (
    (select private.member_media_account_active())
    -- Standard authenticated reads, listings and existing upload/delete workflow.
    -- The official Storage helper uses a transaction-local server-set operation.
    -- Empty operation is ordinary SQL, not a Storage API operation.
    and (
      (coalesce(storage.operation(), '') = ''
        and coalesce(current_setting('request.method', true), '') = '')
      or storage.allow_any_operation(array[
        'object.get_authenticated', 'object.get_authenticated_info',
        'object.list', 'object.list_v2',
        'object.upload', 'object.upload_update',
        'object.delete', 'object.delete_many'
      ])
    )
  )
);

-- Prevent member-issued signed upload capabilities (which skip RLS when used).
-- Existing reservation/ownership policies still apply to normal uploads.
create policy member_media_standard_upload on storage.objects
as restrictive for insert to authenticated
with check (
  bucket_id not in ('progress-photos', 'food-analysis')
  or (coalesce(storage.operation(), '') = ''
        and coalesce(current_setting('request.method', true), '') = '')
  or storage.allow_only_operation('object.upload')
);

create policy member_media_active_delete on storage.objects
as restrictive for delete to authenticated
using (
  bucket_id not in ('progress-photos', 'food-analysis')
  or (select private.member_media_account_active())
);

-- Do not disclose private photo references or analysis snapshots using a stale JWT.
create policy member_progress_photo_active_read on public.progress_photos
as restrictive for select to authenticated
using ((select private.member_media_account_active()));
create policy member_food_photo_active_read on public.food_photo_analyses
as restrictive for select to authenticated
using ((select private.member_media_account_active()));

-- Already-minted bearer URLs are not revoked by RLS; their expiry/object removal
-- or an independently authorized signing-key revocation is required.
