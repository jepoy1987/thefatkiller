-- Effective privilege and fresh-snapshot contract for the private revalidation
-- implementation. No fixtures and no hosted calls.
begin;
create extension if not exists pgtap;
set local search_path=public,extensions,auth;
select no_plan();
with helpers(signature) as (values
 ('private.revalidate_admin_case(uuid,uuid,text,uuid,text)'),
 ('private.lock_admin_case(uuid,text,uuid,text,uuid)'),
 ('private.lock_admin_accounts(uuid,uuid)'),
 ('private.finish_admin_case(uuid,uuid,text,uuid,text)'),
 ('private.admin_mfa_is_ready()'),
 ('private.require_admin_mfa()'),
 ('private.admin_support_lookup(uuid,uuid)'),
 ('private.admin_grant_coach_role(uuid)'),
 ('private.admin_assign_coach_client(uuid,uuid)'),
 ('private.admin_assign_internal_plan(uuid,text)'))
select ok(coalesce(p.prosecdef and p.provolatile='v' and 'search_path=""'=any(p.proconfig)
 and not has_function_privilege('anon',p.oid,'EXECUTE')
 and not has_function_privilege('authenticated',p.oid,'EXECUTE')
 and not has_function_privilege('service_role',p.oid,'EXECUTE')
 and not exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.grantee=0 and a.privilege_type='EXECUTE'),false),
 'private fresh-snapshot helper with no client/service access: '||signature)
from helpers left join pg_proc p on p.oid=to_regprocedure(signature) order by signature;
select ok(to_regprocedure('private.claim_admin_case(uuid,text,uuid,text,uuid)') is null,'Old consuming helper no longer exists');
select ok((select provolatile='v' from pg_proc where oid=to_regprocedure('public.admin_mfa_ready()')),'Public MFA readiness uses fresh snapshot');
select * from finish();
rollback;
