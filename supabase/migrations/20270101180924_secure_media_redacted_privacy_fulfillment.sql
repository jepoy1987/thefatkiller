-- Local draft. No Storage grants, service keys, signed URLs, object writes,
-- automated copying, scheduler or owner enrollment. A trusted DB operator
-- must independently review and prepare the sanitized derivative off-line.
create table private.reviewed_media_delivery (
 id uuid primary key default gen_random_uuid(),
 case_id uuid not null references private.review_case_resolutions(case_id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 source_kind text not null check(source_kind in ('progress_photo','food_photo')),
 source_id uuid not null,
 object_id uuid not null,
 object_version text,
 object_updated_at timestamptz not null,
 bytes bytea not null check(octet_length(bytes) between 57 and 1048576),
 sha256 text not null check(sha256 ~ '^[a-f0-9]{64}$'),
 approved_at timestamptz not null default clock_timestamp(),
 expires_at timestamptz not null,
 deliveries integer not null default 0 check(deliveries between 0 and 2),
 check(expires_at>approved_at and expires_at<=approved_at+interval '1 hour'),
 unique(case_id,source_kind,source_id)
);
alter table private.reviewed_media_delivery enable row level security;
revoke all on private.reviewed_media_delivery from public,anon,authenticated,service_role;
create table private.reviewed_media_delivery_audit (
 id uuid primary key default gen_random_uuid(),
 case_id uuid not null,
 item_id uuid not null,
 action text not null check(action in ('staged','delivered','purged')),
 occurred_at timestamptz not null default clock_timestamp()
);
alter table private.reviewed_media_delivery_audit enable row level security;
revoke all on private.reviewed_media_delivery_audit from public,anon,authenticated,service_role;

-- Narrow PNG container checks: no metadata chunks or trailing content;
-- operator's offline decoder/re-encoder and human review are still required.
create function private.review_png_container(p bytea) returns boolean
language plpgsql immutable set search_path='' as $$
declare pos integer:=8; n integer:=octet_length(p); len bigint; typ text; w bigint; h bigint; seen_data boolean:=false; chunks integer:=0;
begin
 if p is null or n not between 57 and 1048576 or substring(p from 1 for 8)<>decode('89504e470d0a1a0a','hex') then return false; end if;
 while pos+12<=n loop
  chunks:=chunks+1; if chunks>256 then return false; end if;
  len:=get_byte(p,pos)::bigint*16777216+get_byte(p,pos+1)*65536+get_byte(p,pos+2)*256+get_byte(p,pos+3);
  if len>n-pos-12 then return false; end if;
  typ:=encode(substring(p from pos+5 for 4),'hex');
  if pos=8 then
   if typ<>'49484452' or len<>13 then return false; end if;
   w:=get_byte(p,pos+8)::bigint*16777216+get_byte(p,pos+9)*65536+get_byte(p,pos+10)*256+get_byte(p,pos+11);
   h:=get_byte(p,pos+12)::bigint*16777216+get_byte(p,pos+13)*65536+get_byte(p,pos+14)*256+get_byte(p,pos+15);
   if w not between 1 and 2048 or h not between 1 and 2048 or get_byte(p,pos+16)<>8 or get_byte(p,pos+17) not in (2,6) or get_byte(p,pos+18)<>0 or get_byte(p,pos+19)<>0 or get_byte(p,pos+20)<>0 then return false; end if;
  elsif typ='49444154' and len>0 then seen_data:=true;
  elsif typ='49454e44' and len=0 then return seen_data and pos+12=n;
  else return false;
  end if;
  pos:=pos+12+len::integer;
 end loop;
 return false;
end $$;
revoke all on function private.review_png_container(bytea) from public,anon,authenticated,service_role;

-- Only exact consumed, current export authorizations. The member's account
-- advisory lock is held first by tracking_actor; owner staging uses same lock.
create function private.lock_media_review(p_user uuid,p_case uuid default null) returns private.review_case_resolutions
language plpgsql volatile security invoker set search_path='' as $$
declare r private.review_case_resolutions; g private.review_case_grants;
begin
 if current_setting('transaction_isolation')<>'read committed' or p_user is null or not private.account_is_live(p_user) then raise exception 'Media authorization unavailable' using errcode='42501'; end if;
 select x.* into r from private.review_case_resolutions x join private.member_review_requests q on q.user_id=x.user_id and q.kind=x.kind and q.revision=x.request_revision and q.state='queued_local'
 where x.user_id=p_user and x.kind='full_data_access' and x.outcome='export_ready' and x.download_expires_at>clock_timestamp() and (p_case is null or x.case_id=p_case) for update of x;
 if not found then raise exception 'Media authorization unavailable' using errcode='42501'; end if;
 select * into g from private.review_case_grants where id=r.case_id and target_id=p_user and used_at is not null and revoked_at is null and expires_at>clock_timestamp() for share;
 if not found or r.download_expires_at<=clock_timestamp() or not private.account_is_live(p_user) then raise exception 'Media authorization unavailable' using errcode='42501'; end if;
 perform 1 from private.member_review_requests where user_id=p_user and kind='full_data_access' and revision=r.request_revision and state='queued_local' for share;
 if not found then raise exception 'Media authorization unavailable' using errcode='42501'; end if;
 return r;
end $$;
revoke all on function private.lock_media_review(uuid,uuid) from public,anon,authenticated,service_role;

-- Require matching application ownership, private bucket, storage owner,
-- object ID, version and updated time; reject missing/mismatched sources.
create function private.review_media_source(p_user uuid,p_kind text,p_source uuid,p_object uuid,p_version text,p_updated timestamptz) returns boolean
language plpgsql volatile security invoker set search_path='' as $$
declare path text; bucket text;
begin
 if p_kind='progress_photo' then
  bucket:='progress-photos';
  select storage_path into path from public.progress_photos where id=p_source and user_id=p_user for share;
 elsif p_kind='food_photo' then
  bucket:='food-analysis';
  select storage_path into path from public.food_photo_analyses where id=p_source and user_id=p_user and status in ('pending','failed') and expires_at>clock_timestamp() for share;
 else return false; end if;
 if path is null or path !~ ('^'||p_user::text||'/[0-9a-f-]+\.(png|jpg|jpeg|webp)$') then return false; end if;
 perform 1 from storage.buckets where id=bucket and public=false for share;
 if not found then return false; end if;
 perform 1 from storage.objects o where o.id=p_object and o.bucket_id=bucket and o.name=path and o.owner_id=p_user::text and (o.owner is null or o.owner=p_user)
 and o.version is not distinct from p_version and o.updated_at=p_updated and o.archived_at is null and not coalesce(o.is_delete_marker,false) for share;
 if not found then return false; end if;
 return p_kind='progress_photo' or exists(select 1 from public.food_photo_analyses where id=p_source and user_id=p_user and status in ('pending','failed') and expires_at>clock_timestamp());
end $$;
revoke all on function private.review_media_source(uuid,text,uuid,uuid,text,timestamptz) from public,anon,authenticated,service_role;

create function private.stage_reviewed_media(p_case uuid,p_kind text,p_source uuid,p_object uuid,p_version text,p_updated timestamptz,p_bytes bytea,p_digest text,p_confirm boolean)
returns uuid language plpgsql volatile security invoker set search_path='' as $$
declare r private.review_case_resolutions; actor uuid; result uuid; expiry timestamptz; amount bigint; quantity bigint;
begin
 if p_confirm is distinct from true or not private.review_png_container(p_bytes) or p_digest is distinct from encode(sha256(p_bytes),'hex') then raise exception 'Reviewed media unavailable' using errcode='22023'; end if;
 select user_id into actor from private.review_case_resolutions where case_id=p_case;
 if actor is null then raise exception 'Reviewed media unavailable' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended('account:'||actor::text,0));
 r:=private.lock_media_review(actor,p_case);
 if not private.review_media_source(actor,p_kind,p_source,p_object,p_version,p_updated) then raise exception 'Reviewed media unavailable' using errcode='42501'; end if;
 select count(*),coalesce(sum(octet_length(bytes)),0) into quantity,amount from private.reviewed_media_delivery where case_id=p_case;
 if quantity>=10 or amount+octet_length(p_bytes)>5*1024*1024 then raise exception 'Reviewed media limit' using errcode='54000'; end if;
 expiry:=least(r.download_expires_at,clock_timestamp()+interval '1 hour');
 insert into private.reviewed_media_delivery(case_id,user_id,source_kind,source_id,object_id,object_version,object_updated_at,bytes,sha256,expires_at)
 values(p_case,actor,p_kind,p_source,p_object,p_version,p_updated,p_bytes,p_digest,expiry) returning id into result;
 insert into private.reviewed_media_delivery_audit(case_id,item_id,action) values(p_case,result,'staged');
 return result;
end $$;
revoke all on function private.stage_reviewed_media(uuid,text,uuid,uuid,text,timestamptz,bytea,text,boolean) from public,anon,authenticated,service_role;

-- Metadata only; never expose object path, storage IDs, other member IDs or bytes.
create function private.member_reviewed_media_manifest() returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare actor uuid:=private.tracking_actor(); r private.review_case_resolutions; result jsonb;
begin
 begin r:=private.lock_media_review(actor); exception when insufficient_privilege then return '[]'::jsonb; end;
 select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'kind',m.source_kind,'size',octet_length(m.bytes),'expiresAt',m.expires_at,'remaining',2-m.deliveries) order by m.approved_at,m.id),'[]'::jsonb) into result
 from private.reviewed_media_delivery m where m.case_id=r.case_id and m.user_id=actor and m.expires_at>clock_timestamp() and m.deliveries<2
 and private.review_media_source(actor,m.source_kind,m.source_id,m.object_id,m.object_version,m.object_updated_at);
 return result;
end $$;
create function private.member_reviewed_media(p_item uuid) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare actor uuid:=private.tracking_actor(); sid uuid:=(auth.jwt()->>'session_id')::uuid; r private.review_case_resolutions; m private.reviewed_media_delivery;
begin
 r:=private.lock_media_review(actor);
 select * into m from private.reviewed_media_delivery where id=p_item and case_id=r.case_id and user_id=actor and expires_at>clock_timestamp() and deliveries<2 for update;
 if not found or not private.review_media_source(actor,m.source_kind,m.source_id,m.object_id,m.object_version,m.object_updated_at) or m.sha256<>encode(sha256(m.bytes),'hex') or not private.review_png_container(m.bytes) then raise exception 'Media unavailable' using errcode='42501'; end if;
 perform 1 from auth.users where id=actor and (banned_until is null or banned_until<=clock_timestamp()) and not coalesce(is_anonymous,false) for share;
 if not found then raise exception 'Media unavailable' using errcode='42501'; end if;
 perform 1 from auth.sessions where id=sid and user_id=actor and created_at between clock_timestamp()-interval '15 minutes' and clock_timestamp()+interval '5 seconds' and (not_after is null or not_after>clock_timestamp()) for share;
 if not found then raise exception 'Recent sign-in required' using errcode='42501'; end if;
 perform private.tracking_actor();
 if m.expires_at<=clock_timestamp() or r.download_expires_at<=clock_timestamp() or not exists(select 1 from private.review_case_grants where id=r.case_id and revoked_at is null and expires_at>clock_timestamp()) then raise exception 'Media unavailable' using errcode='42501'; end if;
 update private.reviewed_media_delivery set deliveries=deliveries+1 where id=m.id;
 insert into private.reviewed_media_delivery_audit(case_id,item_id,action) values(r.case_id,m.id,'delivered');
 return jsonb_build_object('id',m.id,'memberId',actor,'mediaType','image/png','sha256',m.sha256,'size',octet_length(m.bytes),'base64',replace(encode(m.bytes,'base64'),chr(10),''));
end $$;

-- Trusted owner cleanup; no schedule. No access via a deleted or revoked
-- grant before purge. Audit retains only opaque case/item identifiers.
create function private.purge_reviewed_media() returns bigint language plpgsql volatile security invoker set search_path='' as $$
declare n bigint;
begin
 with removed as (
 delete from private.reviewed_media_delivery m where m.expires_at<=clock_timestamp() or m.deliveries>=2
 or not exists(select 1 from private.review_case_grants g join private.review_case_resolutions r on r.case_id=g.id join private.member_review_requests q on q.user_id=r.user_id and q.kind=r.kind and q.revision=r.request_revision and q.state='queued_local' where g.id=m.case_id and g.revoked_at is null and g.expires_at>clock_timestamp())
 or exists(select 1 from private.account_deletions d where d.user_id=m.user_id)
 returning case_id,id
 ) insert into private.reviewed_media_delivery_audit(case_id,item_id,action) select case_id,id,'purged' from removed;
 get diagnostics n=row_count;
 return n;
end $$;
revoke all on function private.purge_reviewed_media() from public,anon,authenticated,service_role;


-- Purge staged bytes immediately on authorization invalidation. No schedule or
-- Storage mutations; expiration and exhausted copies also have owner purge.
create function private.purge_media_on_review_change() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_table_name='review_case_grants' then
  if new.revoked_at is not null and old.revoked_at is null then
   with removed as (delete from private.reviewed_media_delivery where case_id=new.id returning case_id,id)
   insert into private.reviewed_media_delivery_audit(case_id,item_id,action) select case_id,id,'purged' from removed;
  end if;
 elsif tg_table_name='member_review_requests' then
  if new.kind='full_data_access' and (new.revision<>old.revision or new.state<>'queued_local') then
   with removed as (delete from private.reviewed_media_delivery m using private.review_case_resolutions r where m.case_id=r.case_id and r.user_id=new.user_id and r.kind='full_data_access' and r.request_revision=old.revision returning m.case_id,m.id)
   insert into private.reviewed_media_delivery_audit(case_id,item_id,action) select case_id,id,'purged' from removed;
  end if;
 elsif tg_table_name='account_deletions' then
  with removed as (delete from private.reviewed_media_delivery where user_id=new.user_id returning case_id,id)
  insert into private.reviewed_media_delivery_audit(case_id,item_id,action) select case_id,id,'purged' from removed;
 end if;
 return new;
end $$;
revoke all on function private.purge_media_on_review_change() from public,anon,authenticated,service_role;
create trigger reviewed_media_revoke_purge after update of revoked_at on private.review_case_grants for each row execute function private.purge_media_on_review_change();
create trigger reviewed_media_request_purge after update of revision,state on private.member_review_requests for each row execute function private.purge_media_on_review_change();
create trigger reviewed_media_deletion_purge after insert on private.account_deletions for each row execute function private.purge_media_on_review_change();

-- Redaction is structural, not automated free-text interpretation. This is a
-- separate context/completeness JSON, using the existing reviewed JSON quota.
-- No other participant identity, message body, coach private note count,
-- conversation/relationship identifier, generated output or notification text.
create function private.member_redacted_privacy_context() returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare actor uuid; reviewed jsonb; result jsonb; r private.review_case_resolutions;
begin
 reviewed:=private.member_reviewed_export();
 actor:=private.tracking_actor();
 r:=private.lock_media_review(actor);
 select jsonb_build_object('schemaVersion',1,'scope','redacted_privacy_context','memberId',actor,'generatedAt',clock_timestamp(),
 'identity',(select jsonb_build_object('createdAt',u.created_at,'emailConfirmed',u.email_confirmed_at is not null) from auth.users u where u.id=actor),
 'sharedContext',jsonb_build_object(
 'ownAuthoredMessages',(select count(*) from public.messages m where m.author_user_id=actor and m.deleted_at is null and m.origin in ('client','coach') and exists(select 1 from public.conversation_participants p where p.conversation_id=m.conversation_id and p.user_id=actor and m.created_at>=p.joined_at and (p.left_at is null or m.created_at<=p.left_at))),
 'participations',(select count(*) from public.conversation_participants where user_id=actor),
 'clientVisibleGoals',(select count(*) from public.coach_goals where client_user_id=actor and client_visible),
 'clientVisibleNotes',(select count(*) from public.coach_notes where client_user_id=actor and client_visible),
 'ownNotifications',(select count(*) from public.notifications where user_id=actor),
 'ownNotificationsRead',(select count(*) from public.notifications where user_id=actor and read_at is not null)),
 'mediaInventory',jsonb_build_object('progressReferences',(select count(*) from public.progress_photos where user_id=actor),
 'foodReferences',(select count(*) from public.food_photo_analyses where user_id=actor),
 'reviewedCopies',(select count(*) from private.reviewed_media_delivery where user_id=actor and case_id=r.case_id),
 'availableCopies',(select count(*) from private.reviewed_media_delivery m where m.user_id=actor and m.case_id=r.case_id and m.expires_at>clock_timestamp() and m.deliveries<2 and private.review_media_source(actor,m.source_kind,m.source_id,m.object_id,m.object_version,m.object_updated_at))),
 'fulfillmentComplete',false,
 'excludedCategories',jsonb_build_array('third-party identities and shared record text','private coach records','AI generated content and inputs','unreviewed or expired media bytes','unreviewed legacy fields','external billing and authentication credentials','audit and backup records','large-volume export and human redaction review'))
 into result;
 perform private.tracking_actor();
 if r.download_expires_at<=clock_timestamp() or not exists(select 1 from auth.sessions where id=(auth.jwt()->>'session_id')::uuid and user_id=actor and created_at between clock_timestamp()-interval '15 minutes' and clock_timestamp()+interval '5 seconds') then raise exception 'Review unavailable' using errcode='42501'; end if;
 return result;
end $$;

revoke all on function private.member_reviewed_media_manifest() from public,anon,authenticated,service_role;
grant execute on function private.member_reviewed_media_manifest() to authenticated;
create function public.tfk_member_reviewed_media_manifest() returns jsonb language sql security invoker set search_path='' as $$select private.member_reviewed_media_manifest()$$;
revoke all on function public.tfk_member_reviewed_media_manifest() from public,anon,authenticated,service_role;
grant execute on function public.tfk_member_reviewed_media_manifest() to authenticated;

revoke all on function private.member_reviewed_media(uuid) from public,anon,authenticated,service_role;
grant execute on function private.member_reviewed_media(uuid) to authenticated;
create function public.tfk_member_reviewed_media(p_item uuid) returns jsonb language sql security invoker set search_path='' as $$select private.member_reviewed_media(p_item)$$;
revoke all on function public.tfk_member_reviewed_media(uuid) from public,anon,authenticated,service_role;
grant execute on function public.tfk_member_reviewed_media(uuid) to authenticated;

revoke all on function private.member_redacted_privacy_context() from public,anon,authenticated,service_role;
grant execute on function private.member_redacted_privacy_context() to authenticated;
create function public.tfk_member_redacted_privacy_context() returns jsonb language sql security invoker set search_path='' as $$select private.member_redacted_privacy_context()$$;
revoke all on function public.tfk_member_redacted_privacy_context() from public,anon,authenticated,service_role;
grant execute on function public.tfk_member_redacted_privacy_context() to authenticated;
