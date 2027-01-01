begin;
create extension if not exists pgtap;
set local search_path=public,extensions,auth;
select no_plan();
select ok((select relrowsecurity from pg_class where oid=t::regclass),'RLS: '||t)
 from unnest(array['tfk_stripe_sandbox.recovery_jobs','tfk_stripe_sandbox.recovery_replay_audit']) t;
select ok(not has_table_privilege(r,t,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'),'No direct table grants: '||r||' '||t)
 from unnest(array['anon','authenticated','service_role']) r cross join
 unnest(array['tfk_stripe_sandbox.recovery_jobs','tfk_stripe_sandbox.recovery_replay_audit']) t;
select ok(not has_function_privilege(r,f,'EXECUTE'),'Owner-only operation denied: '||r||' '||f)
 from unnest(array['anon','authenticated','service_role']) r cross join
 unnest(array['tfk_stripe_sandbox.owner_replay_dead_event(text,uuid,text)','tfk_stripe_sandbox.owner_prune_completed_jobs()']) f;
select ok(not has_function_privilege(r,f,'EXECUTE'),'Ordinary caller denied: '||r||' '||f)
 from unnest(array['anon','authenticated']) r cross join
 unnest(array['public.tfk_sandbox_fail_event(uuid,uuid,uuid,text,text)','public.tfk_sandbox_claim_due_event()','public.tfk_sandbox_recovery_health()']) f;
select ok(has_function_privilege('service_role',f,'EXECUTE') and not (select prosecdef from pg_proc where oid=f::regprocedure),'Service invoker bridge: '||f)
 from unnest(array['public.tfk_sandbox_fail_event(uuid,uuid,uuid,text,text)','public.tfk_sandbox_claim_due_event()','public.tfk_sandbox_recovery_health()']) f;
select ok((select count(*)=0 from tfk_stripe_sandbox.recovery_jobs),'Empty recovery jobs by default');
select ok((select count(*)=0 from tfk_stripe_sandbox.recovery_replay_audit),'Empty replay audit by default');
select * from finish();
rollback;
