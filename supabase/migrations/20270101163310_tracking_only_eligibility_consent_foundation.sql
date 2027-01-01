-- Additive local-rehearsal foundation. NO approved policy or active pointer
-- is seeded. This is not activation of the existing web or mobile product.
-- Existing legacy grants/routes are not changed; cross-product enforcement
-- is a separate release blocker. No legacy member is automatically admitted.
create table private.tracking_policy_documents (
  id uuid primary key,
  age_policy text not null check (length(age_policy) between 1 and 80),
  reference_zone text not null check (reference_zone = 'UTC'), -- synthetic review only; jurisdiction pending
  terms_version text not null check (length(terms_version) between 1 and 80),
  terms_text text not null check (length(terms_text) between 1 and 20000),
  privacy_version text not null check (length(privacy_version) between 1 and 80),
  privacy_text text not null check (length(privacy_text) between 1 and 20000),
  processing_version text not null check (length(processing_version) between 1 and 80),
  processing_text text not null check (length(processing_text) between 1 and 20000),
  -- Separate explicit choice for recording is required by this prototype.
  -- Not a determination of legal basis for the actual product.
  created_at timestamptz not null default clock_timestamp()
);
create table private.tracking_policy_current (
  singleton boolean primary key check (singleton),
  policy_id uuid not null references private.tracking_policy_documents(id)
);
create table private.tracking_member_state (
  user_id uuid primary key references auth.users(id) on delete cascade,
  age_status text not null check (age_status in ('adult_declared','restricted')),
  age_policy text not null,
  age_checked_at timestamptz not null default clock_timestamp(),
  policy_id uuid references private.tracking_policy_documents(id),
  terms_digest text,
  privacy_digest text,
  processing_digest text,
  setup_complete boolean not null default false,
  revision bigint not null default 1 check (revision>0)
);
create table private.tracking_receipts (
  user_id uuid not null references auth.users(id) on delete cascade,
  revision bigint not null check (revision>0),
  policy_id uuid not null references private.tracking_policy_documents(id),
  kind text not null check (kind in ('terms_accept','privacy_acknowledge','processing_grant','processing_revoke')),
  content_digest text not null check (content_digest ~ '^[0-9a-f]{64}$'),
  recorded_at timestamptz not null default clock_timestamp(),
  primary key(user_id,revision,kind)
);
-- A single optional neutral check-in marker per UTC date; no body, numbers,
-- habits/target values, scoring, or free text. No automatic recording.
create table private.tracking_check_ins (
  user_id uuid not null references auth.users(id) on delete cascade,
  recorded_date date not null,
  recorded_at timestamptz not null default clock_timestamp(),
  primary key(user_id,recorded_date)
);
alter table private.tracking_policy_documents enable row level security;
alter table private.tracking_policy_current enable row level security;
alter table private.tracking_member_state enable row level security;
alter table private.tracking_receipts enable row level security;
alter table private.tracking_check_ins enable row level security;
revoke all on private.tracking_policy_documents,private.tracking_policy_current,
  private.tracking_member_state,private.tracking_receipts,private.tracking_check_ins
  from public,anon,authenticated,service_role;

-- No publish/activate RPC. Catalog is owner-maintained, immutable in this
-- foundation; explicit new documents use a new ID, never modify in place.
create function private.tracking_reject_document_update() returns trigger
language plpgsql security invoker set search_path='' as $$
begin raise exception 'Tracking policy document is immutable' using errcode='22023'; end;
$$;
revoke all on function private.tracking_reject_document_update() from public,anon,authenticated,service_role;
create trigger tracking_policy_immutable before update on private.tracking_policy_documents
for each row execute function private.tracking_reject_document_update();

-- Only this private definer may read protected state on behalf of the
-- authenticated caller. Every operation locks the same account key used by
-- account deletion, then validates live session and account after the wait.
create function private.tracking_actor() returns uuid
language plpgsql security definer set search_path='' as $$
declare actor uuid := auth.uid(); sid uuid; claims jsonb := auth.jwt();
begin
  if actor is null or coalesce(claims->>'session_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then raise exception 'Authentication required' using errcode='42501'; end if;
  sid := (claims->>'session_id')::uuid;
  perform pg_advisory_xact_lock(hashtextextended('account:'||actor::text,0));
  if not exists(select 1 from auth.users u join auth.sessions s on s.user_id=u.id
      where u.id=actor and s.id=sid and not coalesce(u.is_anonymous,false)
      and (u.banned_until is null or u.banned_until <= clock_timestamp())
      and (s.not_after is null or s.not_after > clock_timestamp()))
     or exists(select 1 from private.account_deletions d where d.user_id=actor)
    then raise exception 'Account unavailable' using errcode='42501'; end if;
  return actor;
end $$;
revoke all on function private.tracking_actor() from public,anon,authenticated,service_role;

create function private.tracking_active_policy() returns private.tracking_policy_documents
language plpgsql security definer set search_path='' as $$
declare result private.tracking_policy_documents;
begin
  select p.* into result from private.tracking_policy_current c
  join private.tracking_policy_documents p on p.id=c.policy_id
  where c.singleton for share of c,p;
  return result;
end $$;
revoke all on function private.tracking_active_policy() from public,anon,authenticated,service_role;

create function private.tracking_digest(p_version text,p_text text) returns text
language sql immutable security invoker set search_path='' as $$
  select encode(sha256(convert_to(jsonb_build_array(p_version,p_text)::text,'UTF8')),'hex')
$$;
revoke all on function private.tracking_digest(text,text) from public,anon,authenticated,service_role;

-- No actual DOB persisted; the boundary is a reference-zone calendar date.
-- Leap day conservative March 1 convention is a synthetic design decision.
create function private.tracking_adult(p_birth date,p_today date) returns boolean
language plpgsql immutable security invoker set search_path='' as $$
declare anniversary date;
begin
  if p_birth is null or p_today is null or not isfinite(p_birth) or not isfinite(p_today)
     or p_birth>p_today or p_birth < date '1900-01-01' then return false; end if;
  anniversary := (p_birth + interval '18 years')::date;
  if extract(month from p_birth)=2 and extract(day from p_birth)=29
     and extract(day from anniversary)=28 then anniversary:=anniversary+1; end if;
  return anniversary<=p_today;
end $$;
revoke all on function private.tracking_adult(date,date) from public,anon,authenticated,service_role;

create function private.tracking_stage(s private.tracking_member_state,p private.tracking_policy_documents) returns text
language sql stable security invoker set search_path='' as $$
 select case
 when p.id is null then 'policy_unavailable'
 when s.user_id is null then 'eligibility_required'
 when s.age_status<>'adult_declared' or s.age_policy is distinct from p.age_policy then 'restricted'
 when s.policy_id is distinct from p.id
   or s.terms_digest is distinct from private.tracking_digest(p.terms_version,p.terms_text)
   or s.privacy_digest is distinct from private.tracking_digest(p.privacy_version,p.privacy_text) then 'notices_required'
 when s.processing_digest is distinct from private.tracking_digest(p.processing_version,p.processing_text) then 'processing_required'
 when not s.setup_complete then 'setup_required'
 else 'tracking_ready' end
$$;
revoke all on function private.tracking_stage(private.tracking_member_state,private.tracking_policy_documents) from public,anon,authenticated,service_role;

create function private.tracking_status() returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=private.tracking_actor(); p private.tracking_policy_documents:=private.tracking_active_policy();
 s private.tracking_member_state; stage text; today date;
begin
 select * into s from private.tracking_member_state where user_id=actor;
 stage:=private.tracking_stage(s,p);
 if stage in ('notices_required','processing_required','setup_required','tracking_ready') then
  today:=(clock_timestamp() at time zone p.reference_zone)::date;
  return jsonb_build_object('stage',stage,'policyId',p.id,
    'terms',jsonb_build_object('version',p.terms_version,'text',p.terms_text,'digest',private.tracking_digest(p.terms_version,p.terms_text)),
    'privacy',jsonb_build_object('version',p.privacy_version,'text',p.privacy_text,'digest',private.tracking_digest(p.privacy_version,p.privacy_text)),
    'processing',jsonb_build_object('version',p.processing_version,'text',p.processing_text,'digest',private.tracking_digest(p.processing_version,p.processing_text)),
    'checkedInToday',case when stage='tracking_ready' then exists(
      select 1 from private.tracking_check_ins where user_id=actor and recorded_date=today) else false end);
 end if;
 return jsonb_build_object('stage',stage);
end $$;
revoke all on function private.tracking_status() from public,anon,authenticated,service_role;

create function private.tracking_declare_age(p_birth date) returns boolean
language plpgsql security definer set search_path='' as $$
declare actor uuid:=private.tracking_actor(); p private.tracking_policy_documents:=private.tracking_active_policy(); eligible boolean;
begin
 if p.id is null then raise exception 'Policy unavailable' using errcode='42501'; end if;
 if exists(select 1 from private.tracking_member_state where user_id=actor) then
  raise exception 'Eligibility review required' using errcode='42501'; end if;
 eligible:=private.tracking_adult(p_birth,(clock_timestamp() at time zone p.reference_zone)::date);
 insert into private.tracking_member_state(user_id,age_status,age_policy) values(actor,case when eligible then 'adult_declared' else 'restricted' end,p.age_policy);
 return eligible;
end $$;
revoke all on function private.tracking_declare_age(date) from public,anon,authenticated,service_role;

create function private.tracking_accept_notices(p_policy uuid,p_terms text,p_privacy text,p_accept boolean,p_ack boolean) returns boolean
language plpgsql security definer set search_path='' as $$
declare actor uuid:=private.tracking_actor(); p private.tracking_policy_documents:=private.tracking_active_policy();
 s private.tracking_member_state; t text; n text; rev bigint;
begin
 select * into s from private.tracking_member_state where user_id=actor;
 t:=private.tracking_digest(p.terms_version,p.terms_text); n:=private.tracking_digest(p.privacy_version,p.privacy_text);
 if p.id is null or s.user_id is null or s.age_status<>'adult_declared' or s.age_policy is distinct from p.age_policy
   or p_policy is distinct from p.id or p_terms is distinct from t or p_privacy is distinct from n
   or p_accept is not true or p_ack is not true then raise exception 'Current notices and explicit choice required' using errcode='42501'; end if;
 if s.policy_id=p.id and s.terms_digest=t and s.privacy_digest=n then return true; end if;
 update private.tracking_member_state set policy_id=p.id,terms_digest=t,privacy_digest=n,
   processing_digest=null,revision=revision+1 where user_id=actor returning revision into rev;
 insert into private.tracking_receipts(user_id,revision,policy_id,kind,content_digest)
 values(actor,rev,p.id,'terms_accept',t),(actor,rev,p.id,'privacy_acknowledge',n);
 return true;
end $$;
revoke all on function private.tracking_accept_notices(uuid,text,text,boolean,boolean) from public,anon,authenticated,service_role;

create function private.tracking_processing_choice(p_policy uuid,p_digest text,p_grant boolean) returns boolean
language plpgsql security definer set search_path='' as $$
declare actor uuid:=private.tracking_actor(); p private.tracking_policy_documents:=private.tracking_active_policy();
 s private.tracking_member_state; d text; rev bigint;
begin
 select * into s from private.tracking_member_state where user_id=actor;
 if p_grant is false then
  -- Withdrawal is available even if a new policy is current or the catalog
  -- is unavailable. Record the previous exact receipt, never a new grant.
  if s.user_id is null or s.processing_digest is null then return true; end if;
  update private.tracking_member_state set processing_digest=null,revision=revision+1 where user_id=actor returning revision into rev;
  insert into private.tracking_receipts(user_id,revision,policy_id,kind,content_digest)
    values(actor,rev,s.policy_id,'processing_revoke',s.processing_digest);
  return true;
 end if;
 d:=private.tracking_digest(p.processing_version,p.processing_text);
 if p_grant is not true or private.tracking_stage(s,p) not in ('processing_required','setup_required','tracking_ready')
   or p_policy is distinct from p.id or p_digest is distinct from d then raise exception 'Current processing choice required' using errcode='42501'; end if;
 if s.processing_digest=d then return true; end if;
 update private.tracking_member_state set processing_digest=d,revision=revision+1 where user_id=actor returning revision into rev;
 insert into private.tracking_receipts(user_id,revision,policy_id,kind,content_digest)
 values(actor,rev,p.id,'processing_grant',d);
 return true;
end $$;
revoke all on function private.tracking_processing_choice(uuid,text,boolean) from public,anon,authenticated,service_role;

create function private.tracking_complete_setup() returns boolean
language plpgsql security definer set search_path='' as $$
declare actor uuid:=private.tracking_actor(); p private.tracking_policy_documents:=private.tracking_active_policy(); s private.tracking_member_state;
begin
 select * into s from private.tracking_member_state where user_id=actor;
 if private.tracking_stage(s,p) not in ('setup_required','tracking_ready') then raise exception 'Setup unavailable' using errcode='42501'; end if;
 if not s.setup_complete then update private.tracking_member_state set setup_complete=true,revision=revision+1 where user_id=actor; end if;
 -- No profile/onboarding_completed, goal row, weight, target or plan writes.
 return true;
end $$;
revoke all on function private.tracking_complete_setup() from public,anon,authenticated,service_role;

create function private.tracking_record_check_in() returns boolean
language plpgsql security definer set search_path='' as $$
declare actor uuid:=private.tracking_actor(); p private.tracking_policy_documents:=private.tracking_active_policy(); s private.tracking_member_state;
begin
 select * into s from private.tracking_member_state where user_id=actor;
 if private.tracking_stage(s,p)<>'tracking_ready' then raise exception 'Tracking unavailable' using errcode='42501'; end if;
 insert into private.tracking_check_ins(user_id,recorded_date)
 values(actor,(clock_timestamp() at time zone p.reference_zone)::date) on conflict do nothing;
 return true;
end $$;
revoke all on function private.tracking_record_check_in() from public,anon,authenticated,service_role;

-- Fixed invoker wrappers, authenticated only. The private implementations
-- are executable by authenticated solely to support these wrappers; each
-- has independently derived actor/session/lock and policy checks.
grant execute on function private.tracking_status(),private.tracking_declare_age(date),
 private.tracking_accept_notices(uuid,text,text,boolean,boolean),private.tracking_processing_choice(uuid,text,boolean),
 private.tracking_complete_setup(),private.tracking_record_check_in() to authenticated;
create function public.tfk_tracking_status() returns jsonb language sql security invoker set search_path='' as $$select private.tracking_status()$$;
create function public.tfk_tracking_declare_age(p_birth date) returns boolean language sql security invoker set search_path='' as $$select private.tracking_declare_age(p_birth)$$;
create function public.tfk_tracking_accept_notices(p_policy uuid,p_terms text,p_privacy text,p_accept boolean,p_ack boolean) returns boolean language sql security invoker set search_path='' as $$select private.tracking_accept_notices(p_policy,p_terms,p_privacy,p_accept,p_ack)$$;
create function public.tfk_tracking_processing_choice(p_policy uuid,p_digest text,p_grant boolean) returns boolean language sql security invoker set search_path='' as $$select private.tracking_processing_choice(p_policy,p_digest,p_grant)$$;
create function public.tfk_tracking_complete_setup() returns boolean language sql security invoker set search_path='' as $$select private.tracking_complete_setup()$$;
create function public.tfk_tracking_record_check_in() returns boolean language sql security invoker set search_path='' as $$select private.tracking_record_check_in()$$;
revoke all on function public.tfk_tracking_status(),public.tfk_tracking_declare_age(date),
 public.tfk_tracking_accept_notices(uuid,text,text,boolean,boolean),public.tfk_tracking_processing_choice(uuid,text,boolean),
 public.tfk_tracking_complete_setup(),public.tfk_tracking_record_check_in() from public,anon,authenticated,service_role;
grant execute on function public.tfk_tracking_status(),public.tfk_tracking_declare_age(date),
 public.tfk_tracking_accept_notices(uuid,text,text,boolean,boolean),public.tfk_tracking_processing_choice(uuid,text,boolean),
 public.tfk_tracking_complete_setup(),public.tfk_tracking_record_check_in() to authenticated;
