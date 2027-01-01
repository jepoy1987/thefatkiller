-- Post-lock revalidation. Preserve every public RPC signature and denial-log
-- wrapper. All new helpers are private and have no client/service execution.
-- READ COMMITTED is required for fresh authorization snapshots after waits.
create or replace function private.admin_mfa_is_ready() returns boolean
language plpgsql volatile security definer set search_path='' as $$
declare claims jsonb:=auth.jwt(); sid uuid; checked_at timestamptz:=clock_timestamp();
 now_epoch numeric:=extract(epoch from checked_at);
begin
 if not private.current_user_is_admin() or not private.account_is_live(auth.uid())
 or claims->>'aal' is distinct from 'aal2'
 or coalesce(claims->>'session_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
 or jsonb_typeof(claims->'amr') is distinct from 'array' then return false; end if;
 sid:=(claims->>'session_id')::uuid;
 if not exists(select 1 from jsonb_array_elements(claims->'amr') e
 where e->>'method'='totp' and
 case when jsonb_typeof(e->'timestamp')='number' then (e->>'timestamp')::numeric between now_epoch-900 and now_epoch+5 else false end)
 then return false; end if;
 return exists(
 select 1 from auth.sessions s
 join auth.mfa_factors f on f.id=s.factor_id and f.user_id=s.user_id and f.status='verified' and f.factor_type='totp'
 join private.admin_mfa_approved_factors p on p.factor_id=f.id and p.operator_id=s.user_id and p.revoked_at is null
 join auth.mfa_amr_claims a on a.session_id=s.id and a.authentication_method='totp'
 where s.id=sid and s.user_id=auth.uid() and s.aal='aal2'
 and (s.not_after is null or s.not_after>checked_at)
 and greatest(a.created_at,a.updated_at) between checked_at-interval '15 minutes' and checked_at+interval '5 seconds'
 );
end; $$;
create or replace function public.admin_mfa_ready() returns boolean
language sql volatile security definer set search_path='' as $$
 select private.admin_mfa_is_ready();
$$;
create or replace function private.require_admin_mfa() returns void
language plpgsql volatile security definer set search_path='' as $$
begin
 if not private.current_user_is_admin() or not private.account_is_live(auth.uid()) then
  raise exception 'Administrator role required' using errcode='42501';
 end if;
 if not private.admin_mfa_is_ready() then
  raise exception 'Administrator MFA verification required' using errcode='42501';
 end if;
end; $$;

-- Read the exact locked case using a fresh SQL statement after each wait.
-- This is a read/check only; it never increments usage or writes success audit.
create function private.revalidate_admin_case(p_id uuid,p_target uuid,p_action text,p_coach uuid default null,p_plan text default null)
returns private.admin_case_grants language plpgsql volatile security definer set search_path='' as $$
declare g private.admin_case_grants;
begin
 if current_setting('transaction_isolation')<>'read committed' then
  raise exception 'Read committed required for administrator operations' using errcode='42501';
 end if;
 perform private.require_admin_mfa();
 if not private.account_is_live(p_target) or (p_coach is not null and not private.account_is_live(p_coach)) then
  raise exception 'Authorized case required' using errcode='42501';
 end if;
 select * into g from private.admin_case_grants c
 where c.id=p_id and c.operator_id=auth.uid() and c.target_id=p_target and c.action=p_action
 and c.coach_id is not distinct from p_coach and c.plan_code is not distinct from p_plan
 and c.revoked_at is null and c.expires_at>clock_timestamp()
 and c.uses<case when p_action='support_lookup' then 10 else 1 end;
 if g.id is null then raise exception 'Authorized case required' using errcode='42501'; end if;
 if p_action='grant_internal_plan' then
  if not coalesce((select internal_grants_enabled from private.admin_operations_config where singleton),false) then
   raise exception 'Internal grants disabled' using errcode='42501'; end if;
  if g.membership_end is null or g.membership_end<=clock_timestamp() then
   raise exception 'Membership grant expired' using errcode='42501'; end if;
 end if;
 return g;
end; $$;

-- Rename the old consuming private helper and replace it with lock-only selection.
-- All privileged callers below are replaced in the same migration transaction.
alter function private.claim_admin_case(uuid,text,uuid,text,uuid) rename to lock_admin_case;
create or replace function private.lock_admin_case(p_target uuid,p_action text,p_coach uuid default null,p_plan text default null,p_case uuid default null)
returns private.admin_case_grants language plpgsql volatile security definer set search_path='' as $$
declare g private.admin_case_grants;
begin
 if current_setting('transaction_isolation')<>'read committed' then
  raise exception 'Read committed required for administrator operations' using errcode='42501';
 end if;
 perform private.require_admin_mfa();
 if not private.account_is_live(p_target) then raise exception 'Authorized case required' using errcode='42501'; end if;
 select * into g from private.admin_case_grants c
 where c.operator_id=auth.uid() and c.target_id=p_target and c.action=p_action
 and c.coach_id is not distinct from p_coach and c.plan_code is not distinct from p_plan
 and (p_case is null or c.id=p_case) and c.revoked_at is null and c.expires_at>clock_timestamp()
 and c.uses<case when p_action='support_lookup' then 10 else 1 end
 order by c.created_at,c.id limit 1 for update;
 if g.id is null then raise exception 'Authorized case required' using errcode='42501'; end if;
 return private.revalidate_admin_case(g.id,p_target,p_action,p_coach,p_plan);
end; $$;

-- Match the account-deletion/mutation advisory key. Account locks are ordered
-- by UUID, after case and (billing only) member-billing lock acquisition.
create function private.lock_admin_accounts(p_target uuid,p_coach uuid default null)
returns void language plpgsql volatile security definer set search_path='' as $$
declare account_id uuid;
begin
 for account_id in select distinct u from unnest(array[auth.uid(),p_target,p_coach]) u where u is not null order by u loop
  perform pg_advisory_xact_lock(hashtextextended('account:'||account_id::text,0));
 end loop;
end; $$;

-- Final serialization: lock current authorization rows, then check with
-- fresh wall clock and predicates. Revocations/disable that commit before
-- these locks win; modifications to locked authority rows wait until commit.
-- Call only while the case and participant locks are already held.
create function private.finish_admin_case(p_id uuid,p_target uuid,p_action text,p_coach uuid default null,p_plan text default null)
returns void language plpgsql volatile security definer set search_path='' as $$
declare sid uuid;
begin
 if p_action='grant_internal_plan' then
  perform 1 from private.admin_operations_config where singleton and internal_grants_enabled for share;
  if not found then raise exception 'Internal grants disabled' using errcode='42501'; end if;
  perform 1 from public.plans where code=p_plan and is_active for share;
  if not found then raise exception 'Active plan not found' using errcode='22023'; end if;
 end if;
 perform 1 from public.user_roles where user_id=auth.uid() and role='admin' for share;
 if not found then raise exception 'Administrator role required' using errcode='42501'; end if;
 perform private.require_admin_mfa();
 sid:=(auth.jwt()->>'session_id')::uuid;
 perform 1 from auth.sessions s
 join auth.mfa_factors f on f.id=s.factor_id and f.user_id=s.user_id and f.status='verified' and f.factor_type='totp'
 join private.admin_mfa_approved_factors p on p.factor_id=f.id and p.operator_id=s.user_id and p.revoked_at is null
 join auth.mfa_amr_claims a on a.session_id=s.id and a.authentication_method='totp'
 where s.id=sid and s.user_id=auth.uid() and s.aal='aal2'
 for share of s,f,p,a;
 if not found then raise exception 'Administrator MFA verification required' using errcode='42501'; end if;
 perform private.revalidate_admin_case(p_id,p_target,p_action,p_coach,p_plan);
 -- No wait on another case holder is possible: this transaction owns the row.
 -- Condition expiry on the atomic usage write as well, not an earlier timestamp.
 update private.admin_case_grants c set uses=uses+1
 where c.id=p_id and c.operator_id=auth.uid() and c.target_id=p_target and c.action=p_action
 and c.coach_id is not distinct from p_coach and c.plan_code is not distinct from p_plan
 and c.revoked_at is null and c.expires_at>clock_timestamp()
 and c.uses<case when p_action='support_lookup' then 10 else 1 end
 and (p_action<>'grant_internal_plan' or c.membership_end>clock_timestamp());
 if not found then raise exception 'Authorized case required' using errcode='42501'; end if;
 insert into private.admin_case_audit(case_id,operator_id,target_id,action) values(p_id,auth.uid(),p_target,p_action);
end; $$;

create or replace function private.admin_support_lookup(p_target_user_id uuid,p_case_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare result jsonb; g private.admin_case_grants;
begin
 if p_case_id is null then raise exception 'Authorized case required' using errcode='42501'; end if;
 g:=private.lock_admin_case(p_target_user_id,'support_lookup',null,null,p_case_id);
 perform private.lock_admin_accounts(p_target_user_id);
 perform private.finish_admin_case(g.id,p_target_user_id,'support_lookup');
 select jsonb_build_object('member_id',p_target_user_id,'plan_code',p.code,'subscription_status',s.status)
 into result from public.user_subscriptions s join public.plans p on p.id=s.plan_id
 where s.user_id=p_target_user_id order by s.created_at desc limit 1;
 return coalesce(result,jsonb_build_object('member_id',p_target_user_id,'plan_code',null,'subscription_status',null));
end; $$;

create or replace function private.admin_grant_coach_role(target_user_id uuid)
returns void language plpgsql volatile security definer set search_path='' as $$
declare g private.admin_case_grants;
begin
 g:=private.lock_admin_case(target_user_id,'grant_coach_role');
 if target_user_id=auth.uid() then raise exception 'Use a dedicated coach account' using errcode='22023'; end if;
 perform private.lock_admin_accounts(target_user_id);
 perform 1 from public.user_roles where user_id=target_user_id and role='user' for update;
 if not found then raise exception 'Target must currently have user role' using errcode='22023'; end if;
 perform private.revalidate_admin_case(g.id,target_user_id,'grant_coach_role');
 update public.user_roles set role='coach' where user_id=target_user_id and role='user';
 if not found then raise exception 'Target must currently have user role' using errcode='22023'; end if;
 -- Provisional changes are rolled back by the public RPC exception boundary
 -- if authorization changed during any remaining write/index/trigger wait.
 perform private.finish_admin_case(g.id,target_user_id,'grant_coach_role');
end; $$;

create or replace function private.admin_assign_coach_client(target_coach_user_id uuid,target_client_user_id uuid)
returns uuid language plpgsql volatile security definer set search_path='' as $$
declare saved_id uuid; g private.admin_case_grants;
begin
 g:=private.lock_admin_case(target_client_user_id,'assign_coach',target_coach_user_id);
 perform private.lock_admin_accounts(target_client_user_id,target_coach_user_id);
 perform 1 from public.user_roles where user_id=target_coach_user_id and role='coach' for share;
 if not found then raise exception 'Coach role required' using errcode='22023'; end if;
 perform 1 from public.user_roles where user_id=target_client_user_id and role='user' for share;
 if not found then raise exception 'Client user role required' using errcode='22023'; end if;
 perform private.revalidate_admin_case(g.id,target_client_user_id,'assign_coach',target_coach_user_id);
 insert into public.coach_client_relationships(coach_user_id,client_user_id,status,started_at)
 values(target_coach_user_id,target_client_user_id,'active',now()) returning id into saved_id;
 insert into public.coaching_privacy_settings(user_id) values(target_client_user_id) on conflict(user_id) do nothing;
 perform private.finish_admin_case(g.id,target_client_user_id,'assign_coach',target_coach_user_id);
 return saved_id;
end; $$;

create or replace function private.admin_assign_internal_plan(target_user_id uuid,target_plan_code text)
returns uuid language plpgsql volatile security definer set search_path='' as $$
declare g private.admin_case_grants; selected_plan_id uuid; created_subscription_id uuid;
begin
 if not coalesce((select internal_grants_enabled from private.admin_operations_config where singleton),false) then
  raise exception 'Internal grants disabled' using errcode='42501'; end if;
 g:=private.lock_admin_case(target_user_id,'grant_internal_plan',null,target_plan_code);
 perform pg_advisory_xact_lock(hashtextextended(target_user_id::text,0));
 perform private.lock_admin_accounts(target_user_id);
 perform 1 from public.user_subscriptions where user_id=target_user_id and status in ('active','trialing','past_due','incomplete') for update;
 -- Check provider state and exact authorization after every explicit pre-write lock.
 if exists(select 1 from public.user_subscriptions where user_id=target_user_id
 and status in ('active','trialing','past_due','incomplete') and provider is distinct from 'internal') then
  raise exception 'Externally managed subscription' using errcode='42501'; end if;
 g:=private.revalidate_admin_case(g.id,target_user_id,'grant_internal_plan',null,target_plan_code);
 select id into selected_plan_id from public.plans where code=target_plan_code and is_active for share;
 if selected_plan_id is null then raise exception 'Active plan not found' using errcode='22023'; end if;
 g:=private.revalidate_admin_case(g.id,target_user_id,'grant_internal_plan',null,target_plan_code);
 update public.user_subscriptions set status='expired',current_period_end=coalesce(current_period_end,now())
 where user_id=target_user_id and status in ('active','trialing','past_due','incomplete') and provider='internal';
 insert into public.user_subscriptions(user_id,plan_id,status,provider,current_period_end)
 values(target_user_id,selected_plan_id,'active','internal',g.membership_end) returning id into created_subscription_id;
 -- Unique-index conflicts can wait after the preceding checks; final check
 -- follows the provisional write so a failed authorization rolls it all back.
 perform private.finish_admin_case(g.id,target_user_id,'grant_internal_plan',null,target_plan_code);
 return created_subscription_id;
end; $$;

revoke all on function private.revalidate_admin_case(uuid,uuid,text,uuid,text),
 private.lock_admin_case(uuid,text,uuid,text,uuid),private.lock_admin_accounts(uuid,uuid),
 private.finish_admin_case(uuid,uuid,text,uuid,text),private.admin_mfa_is_ready(),private.require_admin_mfa(),
 private.admin_support_lookup(uuid,uuid),private.admin_grant_coach_role(uuid),
 private.admin_assign_coach_client(uuid,uuid),private.admin_assign_internal_plan(uuid,text)
 from public,anon,authenticated,service_role;
-- Readiness is still the only public-facing MFA readiness helper; existing
-- public operation wrappers keep their ACL and exception logging unchanged.
revoke all on function public.admin_mfa_ready() from public,anon,authenticated,service_role;
grant execute on function public.admin_mfa_ready() to authenticated;
