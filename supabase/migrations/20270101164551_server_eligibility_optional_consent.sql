-- Release-blocking, tracking-only boundary. Applying this draft would deliberately
-- disable legacy member features for ALL members (including admins). Do not apply
-- to any hosted environment until the owner approves migration and adaptation.
-- Preserve account lifecycle and the six PR74 tracking RPCs only.
-- Revoke existing API grants; restrictive policies also cover column grants and
-- permissive legacy policies. The privileged maintenance/deletion workers retain
-- their existing access. No provider or feature approval is seeded.
do $$
declare r record;
begin
 for r in select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace
  where n.nspname='public' and c.relkind in ('r','p')
 loop
  execute format('revoke all privileges on table public.%I from public,anon,authenticated',r.relname);
  execute format('create policy tfk_tracking_only_lockdown on public.%I as restrictive for all to anon,authenticated using (false) with check (false)',r.relname);
 end loop;
 -- Refuse unreviewed views rather than silently leaving definer-backed reads.
 if exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
   where n.nspname='public' and c.relkind in ('v','m')) then
   raise exception 'Unreviewed view in tracking-only boundary';
 end if;
 for r in select p.oid,p.oid::regprocedure as signature,n.nspname,p.proname,
   has_function_privilege('service_role',p.oid,'execute') as service_execute
   from pg_proc p join pg_namespace n on n.oid=p.pronamespace
   where n.nspname in ('public','private') and p.prokind='f'
     and (has_function_privilege('authenticated',p.oid,'execute') or has_function_privilege('anon',p.oid,'execute'))
     and not ((n.nspname='public' and p.proname in ('request_account_deletion','tfk_tracking_status','tfk_tracking_declare_age','tfk_tracking_accept_notices','tfk_tracking_processing_choice','tfk_tracking_complete_setup','tfk_tracking_record_check_in'))
       or (n.nspname='private' and p.proname in ('tracking_status','tracking_declare_age','tracking_accept_notices','tracking_processing_choice','tracking_complete_setup','tracking_record_check_in')))
 loop
   -- Preserve prior service-role effective privilege even if inherited via PUBLIC.
   if r.service_execute then execute format('grant execute on function %s to service_role',r.signature); end if;
   execute format('revoke execute on function %s from public,anon,authenticated',r.signature);
 end loop;
end $$;
create policy tfk_tracking_only_lockdown on storage.objects as restrictive for all to anon,authenticated using(false) with check(false);
create policy tfk_tracking_only_lockdown on storage.s3_multipart_uploads as restrictive for all to anon,authenticated using(false) with check(false);
create policy tfk_tracking_only_lockdown on storage.s3_multipart_uploads_parts as restrictive for all to anon,authenticated using(false) with check(false);

-- Separate, owner-maintained feature specifications. A processing choice is not
-- product authorization: each legacy adapter remains closed in this migration.
create table private.optional_feature_documents (
 id uuid primary key,
 policy_id uuid not null references private.tracking_policy_documents(id),
 feature text not null check(feature in ('weight','targets','scoring','ai_food_photo','ai_weekly_insights','medication_journal','sensitive_coaching_sharing')),
 version text not null check(length(version) between 1 and 80),
 notice text not null check(length(notice) between 1 and 20000),
 unique(id,feature)
);
create table private.optional_feature_current (
 feature text primary key,
 document_id uuid not null,
 generation uuid not null default gen_random_uuid(),
 foreign key(document_id,feature) references private.optional_feature_documents(id,feature)
);
create table private.optional_feature_choices (
 user_id uuid not null references auth.users(id) on delete cascade,
 feature text not null,
 document_id uuid not null,
 generation uuid not null,
 digest text not null check(digest ~ '^[0-9a-f]{64}$'),
 base_revision bigint not null,
 granted boolean not null,
 revision bigint not null check(revision>0),
 primary key(user_id,feature),
 foreign key(document_id,feature) references private.optional_feature_documents(id,feature)
);
create table private.optional_feature_receipts (
 user_id uuid not null references auth.users(id) on delete cascade,
 feature text not null,
 revision bigint not null,
 document_id uuid not null,
 generation uuid not null,
 digest text not null check(digest ~ '^[0-9a-f]{64}$'),
 granted boolean not null,
 recorded_at timestamptz not null default clock_timestamp(),
 primary key(user_id,feature,revision),
 foreign key(document_id,feature) references private.optional_feature_documents(id,feature)
);
alter table private.optional_feature_documents enable row level security;
alter table private.optional_feature_current enable row level security;
alter table private.optional_feature_choices enable row level security;
alter table private.optional_feature_receipts enable row level security;
revoke all on private.optional_feature_documents,private.optional_feature_current,private.optional_feature_choices,private.optional_feature_receipts from public,anon,authenticated,service_role;
create trigger tfk_optional_document_immutable before update on private.optional_feature_documents
for each row execute function private.tracking_reject_document_update();
create function private.optional_new_generation() returns trigger language plpgsql security invoker set search_path='' as $$
begin new.generation:=gen_random_uuid(); return new; end $$;
revoke all on function private.optional_new_generation() from public,anon,authenticated,service_role;
create trigger tfk_optional_new_generation before insert or update on private.optional_feature_current
for each row execute function private.optional_new_generation();

-- This status never returns stored health data or enables any legacy adapter.
create function private.optional_feature_status() returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=private.tracking_actor(); p private.tracking_policy_documents:=private.tracking_active_policy();
 s private.tracking_member_state; result jsonb;
begin
 select * into s from private.tracking_member_state where user_id=actor;
 if private.tracking_stage(s,p)<>'tracking_ready' then return '[]'::jsonb; end if;
 select coalesce(jsonb_agg(jsonb_build_object('feature',d.feature,'documentId',d.id,'generation',c.generation,'version',d.version,'notice',d.notice,
  'digest',private.tracking_digest(d.version,d.notice),'consentCurrent',coalesce(a.granted and a.document_id=d.id and a.generation=c.generation and a.base_revision=s.revision and a.digest=private.tracking_digest(d.version,d.notice),false),
  'available',false) order by d.feature),'[]'::jsonb) into result
 from private.optional_feature_current c join private.optional_feature_documents d on d.id=c.document_id and d.feature=c.feature
 left join private.optional_feature_choices a on a.user_id=actor and a.feature=c.feature
 where d.policy_id=p.id;
 return result;
end $$;
revoke all on function private.optional_feature_status() from public,anon,authenticated,service_role;
create function private.optional_feature_choice(p_feature text,p_document uuid,p_generation uuid,p_digest text,p_grant boolean)
returns boolean language plpgsql security definer set search_path='' as $$
declare actor uuid:=private.tracking_actor(); p private.tracking_policy_documents:=private.tracking_active_policy();
 s private.tracking_member_state; a private.optional_feature_choices; d private.optional_feature_documents; gen uuid; dig text; rev bigint;
begin
 if p_feature is null or p_feature not in ('weight','targets','scoring','ai_food_photo','ai_weekly_insights','medication_journal','sensitive_coaching_sharing')
 or p_grant is null then raise exception 'Explicit feature choice required' using errcode='42501'; end if;
 select * into a from private.optional_feature_choices where user_id=actor and feature=p_feature;
 if p_grant is false then
  if a.user_id is null or not a.granted then return true; end if;
  update private.optional_feature_choices set granted=false,revision=revision+1 where user_id=actor and feature=p_feature returning revision into rev;
  insert into private.optional_feature_receipts(user_id,feature,revision,document_id,generation,digest,granted)
  values(actor,p_feature,rev,a.document_id,a.generation,a.digest,false);
  return true;
 end if;
 select * into s from private.tracking_member_state where user_id=actor;
 if private.tracking_stage(s,p)<>'tracking_ready' then raise exception 'Tracking setup required' using errcode='42501'; end if;
 select x.* into d from private.optional_feature_current c join private.optional_feature_documents x on x.id=c.document_id and x.feature=c.feature
 where c.feature=p_feature and x.policy_id=p.id for share of c,x;
 select generation into gen from private.optional_feature_current where feature=p_feature;
 dig:=private.tracking_digest(d.version,d.notice);
 if d.id is null or p_document is distinct from d.id or p_generation is distinct from gen or p_digest is distinct from dig
 then raise exception 'Current approved feature notice required' using errcode='42501'; end if;
 if a.granted and a.document_id=d.id and a.generation=gen and a.digest=dig and a.base_revision=s.revision then return true; end if;
 rev:=coalesce(a.revision,0)+1;
 insert into private.optional_feature_choices(user_id,feature,document_id,generation,digest,base_revision,granted,revision)
 values(actor,p_feature,d.id,gen,dig,s.revision,true,rev)
 on conflict(user_id,feature) do update set document_id=excluded.document_id,generation=excluded.generation,digest=excluded.digest,base_revision=excluded.base_revision,granted=true,revision=excluded.revision;
 insert into private.optional_feature_receipts(user_id,feature,revision,document_id,generation,digest,granted)
 values(actor,p_feature,rev,d.id,gen,dig,true);
 return true;
end $$;
revoke all on function private.optional_feature_choice(text,uuid,uuid,text,boolean) from public,anon,authenticated,service_role;
grant execute on function private.optional_feature_status(),private.optional_feature_choice(text,uuid,uuid,text,boolean) to authenticated;
create function public.tfk_optional_feature_status() returns jsonb language sql security invoker set search_path='' as $$select private.optional_feature_status()$$;
create function public.tfk_optional_feature_choice(p_feature text,p_document uuid,p_generation uuid,p_digest text,p_grant boolean) returns boolean language sql security invoker set search_path='' as $$select private.optional_feature_choice(p_feature,p_document,p_generation,p_digest,p_grant)$$;
revoke all on function public.tfk_optional_feature_status(),public.tfk_optional_feature_choice(text,uuid,uuid,text,boolean) from public,anon,authenticated,service_role;
grant execute on function public.tfk_optional_feature_status(),public.tfk_optional_feature_choice(text,uuid,uuid,text,boolean) to authenticated;

-- Do not resurrect previously accepted base policy IDs by rolling the pointer
-- back. A corrected/reissued policy needs a new immutable ID.
create table private.tracking_policy_publication_history (
 policy_id uuid primary key references private.tracking_policy_documents(id),
 published_at timestamptz not null default clock_timestamp()
);
alter table private.tracking_policy_publication_history enable row level security;
revoke all on private.tracking_policy_publication_history from public,anon,authenticated,service_role;
insert into private.tracking_policy_publication_history(policy_id) select policy_id from private.tracking_policy_current;
create function private.tracking_policy_no_republication() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if tg_op='UPDATE' and new.policy_id=old.policy_id then return new; end if;
 insert into private.tracking_policy_publication_history(policy_id) values(new.policy_id);
 return new;
end $$;
revoke all on function private.tracking_policy_no_republication() from public,anon,authenticated,service_role;
create trigger tfk_tracking_policy_no_republication before insert or update on private.tracking_policy_current
for each row execute function private.tracking_policy_no_republication();
