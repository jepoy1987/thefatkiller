-- Draft-local administrator step-up. All prior operational scopes remain mandatory.
-- A factor enrolled with only a password does not automatically authorize an admin.
create table private.admin_mfa_approved_factors (
 factor_id uuid primary key references auth.mfa_factors(id) on delete cascade,
 operator_id uuid not null references auth.users(id) on delete cascade,
 approved_by uuid not null references auth.users(id) on delete cascade,
 approved_at timestamptz not null default now(),
 revoked_at timestamptz,
 check(operator_id<>approved_by)
);
alter table private.admin_mfa_approved_factors enable row level security;
revoke all on private.admin_mfa_approved_factors from public,anon,authenticated,service_role;

-- Signed claim is verified by the Data API; cross-check the live Auth state.
-- A fresh access-token refresh alone is not step-up. TOTP AMR must be recent.
create function private.admin_mfa_is_ready() returns boolean
language plpgsql stable security definer set search_path='' as $$
declare claims jsonb:=auth.jwt(); sid uuid; now_epoch numeric:=extract(epoch from statement_timestamp());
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
 and (s.not_after is null or s.not_after>statement_timestamp())
 and greatest(a.created_at,a.updated_at) between statement_timestamp()-interval '15 minutes' and statement_timestamp()+interval '5 seconds'
 );
end; $$;
revoke all on function private.admin_mfa_is_ready() from public,anon,authenticated,service_role;

create function public.admin_mfa_ready() returns boolean
language sql stable security definer set search_path='' as $$
 select private.admin_mfa_is_ready();
$$;
revoke all on function public.admin_mfa_ready() from public,anon,authenticated,service_role;
grant execute on function public.admin_mfa_ready() to authenticated;

create function private.require_admin_mfa() returns void
language plpgsql stable security definer set search_path='' as $$
begin
 if not private.current_user_is_admin() or not private.account_is_live(auth.uid()) then
  raise exception 'Administrator role required' using errcode='42501';
 end if;
 if not private.admin_mfa_is_ready() then
  raise exception 'Administrator MFA verification required' using errcode='42501';
 end if;
end; $$;
revoke all on function private.require_admin_mfa() from public,anon,authenticated,service_role;

-- Denied transactions cannot persist database inserts. Emit deliberately bounded
-- DB server log events (not client-supplied message text) before rethrowing.
-- The existing private case audit remains the transactional success ledger.
create function private.log_admin_operation_failure(p_operation text,p_state text,p_message text) returns void
language plpgsql security definer set search_path='' as $$
declare reason text;
begin
 if p_operation not in ('support_lookup','grant_coach_role','assign_coach','grant_internal_plan') then return; end if;
 reason:=case
 when p_state='42501' and p_message='Administrator MFA verification required' then 'mfa_required'
 when p_state='42501' and p_message='Administrator role required' then 'role_required'
 when p_state='42501' then 'authorization_denied'
 when p_state='22023' then 'invalid_operation'
 when p_state='23505' then 'conflict'
 else 'operation_failed' end;
 raise log 'TFK_ADMIN_SECURITY %',jsonb_build_object(
  'version',1,'event','admin_operation_failure','operation',p_operation,'reason',reason,
  'actor_id',auth.uid(),'occurred_at',clock_timestamp());
end; $$;
revoke all on function private.log_admin_operation_failure(text,text,text) from public,anon,authenticated,service_role;

-- Move implementation bodies out of the exposed schema. Public signatures and
-- SQLSTATE behavior are preserved while all calls pass the MFA/log boundary.
alter function public.admin_support_lookup(uuid,uuid) set schema private;
alter function public.admin_grant_coach_role(uuid) set schema private;
alter function public.admin_assign_coach_client(uuid,uuid) set schema private;
alter function public.admin_assign_internal_plan(uuid,text) set schema private;
revoke all on function private.admin_support_lookup(uuid,uuid),private.admin_grant_coach_role(uuid),
 private.admin_assign_coach_client(uuid,uuid),private.admin_assign_internal_plan(uuid,text)
 from public,anon,authenticated,service_role;

create function public.admin_support_lookup(p_target_user_id uuid,p_case_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 perform private.require_admin_mfa();
 return private.admin_support_lookup(p_target_user_id,p_case_id);
exception when others then
 perform private.log_admin_operation_failure('support_lookup',SQLSTATE,SQLERRM);
 raise;
end; $$;
create function public.admin_grant_coach_role(target_user_id uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
 perform private.require_admin_mfa();
 perform private.admin_grant_coach_role(target_user_id);
exception when others then
 perform private.log_admin_operation_failure('grant_coach_role',SQLSTATE,SQLERRM);
 raise;
end; $$;
create function public.admin_assign_coach_client(target_coach_user_id uuid,target_client_user_id uuid)
returns uuid language plpgsql security definer set search_path='' as $$
begin
 perform private.require_admin_mfa();
 return private.admin_assign_coach_client(target_coach_user_id,target_client_user_id);
exception when others then
 perform private.log_admin_operation_failure('assign_coach',SQLSTATE,SQLERRM);
 raise;
end; $$;
create function public.admin_assign_internal_plan(target_user_id uuid,target_plan_code text)
returns uuid language plpgsql security definer set search_path='' as $$
begin
 perform private.require_admin_mfa();
 return private.admin_assign_internal_plan(target_user_id,target_plan_code);
exception when others then
 perform private.log_admin_operation_failure('grant_internal_plan',SQLSTATE,SQLERRM);
 raise;
end; $$;
revoke all on function public.admin_support_lookup(uuid,uuid),public.admin_grant_coach_role(uuid),
 public.admin_assign_coach_client(uuid,uuid),public.admin_assign_internal_plan(uuid,text)
 from public,anon,authenticated,service_role;
grant execute on function public.admin_support_lookup(uuid,uuid),public.admin_grant_coach_role(uuid),
 public.admin_assign_coach_client(uuid,uuid),public.admin_assign_internal_plan(uuid,text) to authenticated;
