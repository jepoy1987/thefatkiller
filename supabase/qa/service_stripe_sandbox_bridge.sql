-- Run ONLY in the same rollback-only synthetic staging transaction as
-- private_stripe_sandbox_reservations.sql. Set tfk_test.free_user first.
-- Check exact service-only grants before exercising the existing store suite.
do $qa$
begin
  if (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname='public' and p.proname like 'tfk_sandbox_%')<>6 then
    raise exception 'Unexpected bridge function count';
  end if;
  if exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname like 'tfk_sandbox_%'
      and (p.prosecdef or not coalesce('search_path=""'=any(p.proconfig),false) or
        has_function_privilege('anon',p.oid,'EXECUTE') or
        has_function_privilege('authenticated',p.oid,'EXECUTE') or
        not has_function_privilege('service_role',p.oid,'EXECUTE'))) then
    raise exception 'Unexpected bridge grants or execution mode';
  end if;
end $qa$;
set local role anon;
do $qa$
begin
  begin
    perform public.tfk_sandbox_claim_checkout(current_setting('tfk_test.free_user')::uuid);
    raise exception 'Anonymous role unexpectedly reached bridge';
  exception when insufficient_privilege then null;
  end;
end $qa$;
reset role;
set local role authenticated;
do $qa$
begin
  begin
    perform public.tfk_sandbox_claim_checkout(current_setting('tfk_test.free_user')::uuid);
    raise exception 'Authenticated role unexpectedly reached bridge';
  exception when insufficient_privilege then null;
  end;
end $qa$;
reset role;
-- Then run the existing 50-assertion store suite with the six exact private
-- operation calls replaced by public.tfk_sandbox_<same_name>; do not replace
-- table names, grants, or helper functions. All seeded test data rolls back.
