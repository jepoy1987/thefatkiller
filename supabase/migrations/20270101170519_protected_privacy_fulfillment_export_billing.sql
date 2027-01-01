-- Draft/local only. No legacy grants reopened, no payment mutation or provider
-- calls. Grants are issued by the trusted DB owner, not by an admin client.
create table private.review_case_grants (
 id uuid primary key default gen_random_uuid(),
 operator_id uuid not null references auth.users(id) on delete cascade,
 target_id uuid not null references auth.users(id) on delete cascade,
 approved_by uuid not null references auth.users(id) on delete cascade,
 kind text not null check(kind in ('full_data_access','eligibility_review','privacy_support','billing_support','cancellation_review')),
 request_revision bigint not null check(request_revision>0),
 created_at timestamptz not null default clock_timestamp(),
 expires_at timestamptz not null,
 revoked_at timestamptz,
 used_at timestamptz,
 inspections integer not null default 0 check(inspections between 0 and 10),
 check(operator_id<>target_id and operator_id<>approved_by and target_id<>approved_by),
 check(expires_at>created_at and expires_at<=created_at+interval '24 hours')
);
create table private.review_case_resolutions (
 case_id uuid primary key references private.review_case_grants(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 kind text not null,
 request_revision bigint not null,
 outcome text not null check(outcome in ('export_ready','eligibility_review_recorded','privacy_review_recorded','billing_review_recorded','cancellation_recorded_locally','cancellation_unconfirmed')),
 resolved_at timestamptz not null default clock_timestamp(),
 download_expires_at timestamptz,
 downloads integer not null default 0 check(downloads between 0 and 3),
 unique(user_id,kind,request_revision),
 foreign key(user_id,kind) references private.member_review_requests(user_id,kind) on delete cascade,
 check((outcome='export_ready')=(download_expires_at is not null))
);
-- Durable minimal case evidence: no raw member record, financial identifier,
-- health content, export bytes or free text. No FK to prevent deletion of audit.
create table private.review_case_events (
 id uuid primary key default gen_random_uuid(),
 case_id uuid not null,
 operator_id uuid,
 approved_by uuid,
 kind text not null,
 request_revision bigint not null,
 event text not null check(event in ('issued','revoked','inspected','resolved','downloaded')),
 outcome text,
 occurred_at timestamptz not null default clock_timestamp()
);
alter table private.review_case_grants enable row level security;
alter table private.review_case_resolutions enable row level security;
alter table private.review_case_events enable row level security;
revoke all on private.review_case_grants,private.review_case_resolutions,private.review_case_events from public,anon,authenticated,service_role;

create function private.issue_review_case(p_operator uuid,p_target uuid,p_approved_by uuid,p_kind text,p_revision bigint,p_expires timestamptz)
returns uuid language plpgsql security invoker set search_path='' as $$
declare result uuid;
begin
 if not private.account_is_live(p_operator) or not private.account_is_live(p_target) or not private.account_is_live(p_approved_by)
 or not exists(select 1 from public.user_roles where user_id=p_operator and role='admin')
 or not exists(select 1 from private.member_review_requests where user_id=p_target and kind=p_kind and revision=p_revision and state='queued_local' for share)
 or exists(select 1 from private.review_case_resolutions where user_id=p_target and kind=p_kind and request_revision=p_revision) then
  raise exception 'Current review request required' using errcode='42501'; end if;
 insert into private.review_case_grants(operator_id,target_id,approved_by,kind,request_revision,expires_at) values(p_operator,p_target,p_approved_by,p_kind,p_revision,p_expires) returning id into result;
 insert into private.review_case_events(case_id,operator_id,approved_by,kind,request_revision,event) values(result,p_operator,p_approved_by,p_kind,p_revision,'issued');
 return result;
end $$;
revoke all on function private.issue_review_case(uuid,uuid,uuid,text,bigint,timestamptz) from public,anon,authenticated,service_role;
create function private.revoke_review_case(p_case uuid) returns boolean language plpgsql security invoker set search_path='' as $$
declare g private.review_case_grants;
begin
 update private.review_case_grants set revoked_at=clock_timestamp() where id=p_case and revoked_at is null returning * into g;
 if g.id is null then return false; end if;
 insert into private.review_case_events(case_id,operator_id,kind,request_revision,event) values(g.id,g.operator_id,g.kind,g.request_revision,'revoked');
 return true;
end $$;
revoke all on function private.revoke_review_case(uuid) from public,anon,authenticated,service_role;

-- Exact case first, then the established sorted account locks. Fresh
-- authorization rows are share-locked after waits; request revision and expiry
-- are revalidated under lock before a mutation or disclosure.
create function private.lock_review_case(p_case uuid) returns private.review_case_grants
language plpgsql volatile security definer set search_path='' as $$
declare g private.review_case_grants; sid uuid;
begin
 if current_setting('transaction_isolation')<>'read committed' then raise exception 'Review unavailable' using errcode='42501'; end if;
 perform private.require_admin_mfa();
 select * into g from private.review_case_grants where id=p_case and operator_id=auth.uid() and revoked_at is null and used_at is null and expires_at>clock_timestamp() for update;
 if g.id is null then raise exception 'Review unavailable' using errcode='42501'; end if;
 perform private.lock_admin_accounts(g.target_id);
 perform 1 from auth.users where id in (g.operator_id,g.target_id) and (banned_until is null or banned_until<=clock_timestamp()) and not coalesce(is_anonymous,false) order by id for share;
 if (select count(*) from auth.users where id in (g.operator_id,g.target_id) and (banned_until is null or banned_until<=clock_timestamp()) and not coalesce(is_anonymous,false))<>2 then raise exception 'Review unavailable' using errcode='42501'; end if;
 perform 1 from public.user_roles where user_id=auth.uid() and role='admin' for share;
 if not found then raise exception 'Review unavailable' using errcode='42501'; end if;
 perform private.require_admin_mfa();
 sid:=(auth.jwt()->>'session_id')::uuid;
 perform 1 from auth.sessions s join auth.mfa_factors f on f.id=s.factor_id and f.user_id=s.user_id and f.status='verified' and f.factor_type='totp'
 join private.admin_mfa_approved_factors p on p.factor_id=f.id and p.operator_id=s.user_id and p.revoked_at is null
 join auth.mfa_amr_claims a on a.session_id=s.id and a.authentication_method='totp'
 where s.id=sid and s.user_id=auth.uid() and s.aal='aal2' for share of s,f,p,a;
 if not found then raise exception 'Review unavailable' using errcode='42501'; end if;
 perform 1 from private.member_review_requests where user_id=g.target_id and kind=g.kind and revision=g.request_revision and state='queued_local' for update;
 if not found or not private.account_is_live(g.target_id) or g.expires_at<=clock_timestamp()
 or exists(select 1 from private.review_case_resolutions where user_id=g.target_id and kind=g.kind and request_revision=g.request_revision) then raise exception 'Review unavailable' using errcode='42501'; end if;
 perform private.require_admin_mfa();
 return g;
end $$;
revoke all on function private.lock_review_case(uuid) from public,anon,authenticated,service_role;

create function private.admin_review_case(p_case uuid,p_resolve boolean) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare g private.review_case_grants; outcome text; local_subscription record;
begin
 if p_resolve is null then raise exception 'Review unavailable' using errcode='42501'; end if;
 g:=private.lock_review_case(p_case);
 if p_resolve then
  outcome:=case g.kind when 'full_data_access' then 'export_ready' when 'eligibility_review' then 'eligibility_review_recorded' when 'privacy_support' then 'privacy_review_recorded' when 'billing_support' then 'billing_review_recorded' else 'cancellation_unconfirmed' end;
  if g.kind='cancellation_review' then
   -- Only the recorded state, never an admin assertion or provider call.
   select status,cancel_at_period_end into local_subscription from public.user_subscriptions where user_id=g.target_id
   order by (status in ('active','trialing','past_due','incomplete')) desc,updated_at desc,id desc limit 1 for share;
   if found and (local_subscription.status='canceled' or (local_subscription.status in ('active','trialing','past_due','incomplete') and local_subscription.cancel_at_period_end)) then outcome:='cancellation_recorded_locally'; end if;
  end if;
  perform private.require_admin_mfa();
  update private.review_case_grants set used_at=clock_timestamp() where id=g.id and used_at is null and revoked_at is null and expires_at>clock_timestamp();
  if not found then raise exception 'Review unavailable' using errcode='42501'; end if;
  insert into private.review_case_resolutions(case_id,user_id,kind,request_revision,outcome,download_expires_at)
  values(g.id,g.target_id,g.kind,g.request_revision,outcome,case when outcome='export_ready' then g.expires_at else null end);
  insert into private.review_case_events(case_id,operator_id,kind,request_revision,event,outcome) values(g.id,g.operator_id,g.kind,g.request_revision,'resolved',outcome);
 else
  update private.review_case_grants set inspections=inspections+1 where id=g.id and inspections<10 and expires_at>clock_timestamp();
  if not found then raise exception 'Review unavailable' using errcode='42501'; end if;
  insert into private.review_case_events(case_id,operator_id,kind,request_revision,event) values(g.id,g.operator_id,g.kind,g.request_revision,'inspected');
 end if;
 -- Only target-specific metadata; administrator never receives export content.
 return jsonb_build_object('caseId',g.id,'targetId',g.target_id,'kind',g.kind,'revision',g.request_revision,'expiresAt',g.expires_at,'outcome',outcome);
exception when others then
 raise log 'tfk_review_case_denied sqlstate=%',sqlstate;
 raise;
end $$;
revoke all on function private.admin_review_case(uuid,boolean) from public,anon,authenticated,service_role;

create function private.member_fulfillment_status() returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=private.tracking_actor(); result jsonb;
begin
 select coalesce(jsonb_agg(jsonb_build_object('kind',r.kind,'revision',r.request_revision,'outcome',r.outcome,'recordedAt',r.resolved_at,
 'downloadAvailable',coalesce(r.outcome='export_ready' and r.download_expires_at>clock_timestamp() and r.downloads<3 and g.revoked_at is null,false),
 'downloadExpiresAt',r.download_expires_at) order by r.kind),'[]'::jsonb) into result
 from private.review_case_resolutions r join private.member_review_requests q on q.user_id=r.user_id and q.kind=r.kind and q.revision=r.request_revision and q.state='queued_local'
 join private.review_case_grants g on g.id=r.case_id where r.user_id=actor;
 return result;
end $$;
revoke all on function private.member_fulfillment_status() from public,anon,authenticated,service_role;

-- Member-only delivery of reviewed structured data. No third-party/shared
-- records, credentials, raw date of birth, provider IDs, free text or media.
-- The response explicitly declares partial scope and excluded categories.
create function private.member_reviewed_export() returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare actor uuid:=private.tracking_actor(); sid uuid:=(auth.jwt()->>'session_id')::uuid; r private.review_case_resolutions; g private.review_case_grants; result jsonb; total bigint;
begin
 if current_setting('transaction_isolation')<>'read committed' then raise exception 'Export unavailable' using errcode='42501'; end if;
 select x.* into r from private.review_case_resolutions x join private.member_review_requests q on q.user_id=x.user_id and q.kind=x.kind and q.revision=x.request_revision and q.state='queued_local'
 where x.user_id=actor and x.kind='full_data_access' and x.outcome='export_ready' and x.download_expires_at>clock_timestamp() and x.downloads<3 for update of x;
 if r.case_id is null then raise exception 'Export unavailable' using errcode='42501'; end if;
 -- The approval is visible only after the grant is consumed: no unconsumed
 -- case lock/account lock cycle. Revocation must serialize with delivery.
 select * into g from private.review_case_grants where id=r.case_id and used_at is not null and revoked_at is null and target_id=actor and expires_at>clock_timestamp() for share;
 if g.id is null then raise exception 'Export unavailable' using errcode='42501'; end if;
 perform 1 from auth.users where id=actor and (banned_until is null or banned_until<=clock_timestamp()) and not coalesce(is_anonymous,false) for share;
 if not found then raise exception 'Export unavailable' using errcode='42501'; end if;
 -- Fresh sign-in required for this more sensitive delivery, not just a stale
 -- access token. Lock the current session and revalidate after the wait.
 perform 1 from auth.sessions where id=sid and user_id=actor and created_at between clock_timestamp()-interval '15 minutes' and clock_timestamp()+interval '5 seconds'
 and (not_after is null or not_after>clock_timestamp()) for share;
 if not found then raise exception 'Recent sign-in required' using errcode='42501'; end if;
 perform private.tracking_actor();
 select (select count(*) from public.weight_entries where user_id=actor)+(select count(*) from public.body_measurements where user_id=actor)
 +(select count(*) from public.water_logs where user_id=actor)+(select count(*) from public.daily_check_ins where user_id=actor)
 into total;
 if total>5000 then raise exception 'Export exceeds reviewed scope' using errcode='54000'; end if;
 select jsonb_build_object('schemaVersion',1,'scope','reviewed_account_subset','generatedAt',clock_timestamp(),'memberId',actor,
 'trackingFoundation',private.member_tracking_export(),
 'profile',(select jsonb_build_object('firstName',p.first_name,'lastName',p.last_name,'displayName',p.display_name,'timezone',p.timezone) from public.profiles p where p.id=actor),
 'weightEntries',(select coalesce(jsonb_agg(jsonb_build_object('id',w.id,'weightKg',w.weight_kg,'recordedAt',w.recorded_at) order by w.recorded_at,w.id),'[]'::jsonb) from public.weight_entries w where w.user_id=actor),
 'bodyMeasurements',(select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'type',m.measurement_type,'value',m.value,'recordedAt',m.recorded_at) order by m.recorded_at,m.id),'[]'::jsonb) from public.body_measurements m where m.user_id=actor),
 'waterLogs',(select coalesce(jsonb_agg(jsonb_build_object('id',w.id,'amountMl',w.amount_ml,'loggedAt',w.logged_at) order by w.logged_at,w.id),'[]'::jsonb) from public.water_logs w where w.user_id=actor),
 'dailyCheckIns',(select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'date',c.check_in_date,'mood',c.mood,'energy',c.energy,'hunger',c.hunger,'sleepQuality',c.sleep_quality,'stress',c.stress) order by c.check_in_date,c.id),'[]'::jsonb) from public.daily_check_ins c where c.user_id=actor),
 'billingSummary',private.member_billing_summary(),
 'excludedCategories',jsonb_build_array('unreviewed legacy fields and records','shared or third-party data','free text','media and storage data','provider identifiers','authentication credentials','backup and audit records')) into result;
 if octet_length(result::text)>4*1024*1024 then raise exception 'Export exceeds reviewed scope' using errcode='54000'; end if;
 perform private.tracking_actor();
 if not exists(select 1 from auth.sessions where id=sid and user_id=actor and created_at between clock_timestamp()-interval '15 minutes' and clock_timestamp()+interval '5 seconds') then raise exception 'Recent sign-in required' using errcode='42501'; end if;
 update private.review_case_resolutions set downloads=downloads+1 where case_id=r.case_id and downloads<3 and download_expires_at>clock_timestamp();
 if not found or g.expires_at<=clock_timestamp() then raise exception 'Export unavailable' using errcode='42501'; end if;
 insert into private.review_case_events(case_id,kind,request_revision,event) values(r.case_id,r.kind,r.request_revision,'downloaded');
 return result;
end $$;
revoke all on function private.member_reviewed_export() from public,anon,authenticated,service_role;

grant execute on function private.admin_review_case(uuid,boolean),private.member_fulfillment_status(),private.member_reviewed_export() to authenticated;
create function public.tfk_admin_review_case(p_case uuid,p_resolve boolean) returns jsonb language sql security invoker set search_path='' as $$select private.admin_review_case(p_case,p_resolve)$$;
create function public.tfk_member_fulfillment_status() returns jsonb language sql security invoker set search_path='' as $$select private.member_fulfillment_status()$$;
create function public.tfk_member_reviewed_export() returns jsonb language sql security invoker set search_path='' as $$select private.member_reviewed_export()$$;
revoke all on function public.tfk_admin_review_case(uuid,boolean),public.tfk_member_fulfillment_status(),public.tfk_member_reviewed_export() from public,anon,authenticated,service_role;
grant execute on function public.tfk_admin_review_case(uuid,boolean),public.tfk_member_fulfillment_status(),public.tfk_member_reviewed_export() to authenticated;
-- Only self readiness, not a role or data enumeration endpoint.
create function private.admin_review_access() returns text language plpgsql security definer set search_path='' as $$
declare actor uuid:=private.tracking_actor();
begin
 if not private.current_user_is_admin() then return 'denied'; end if;
 return case when private.admin_mfa_is_ready() then 'ready' else 'mfa_required' end;
end $$;
revoke all on function private.admin_review_access() from public,anon,authenticated,service_role;
grant execute on function private.admin_review_access() to authenticated;
create function public.tfk_admin_review_access() returns text language sql security invoker set search_path='' as $$select private.admin_review_access()$$;
revoke all on function public.tfk_admin_review_access() from public,anon,authenticated,service_role;
grant execute on function public.tfk_admin_review_access() to authenticated;
