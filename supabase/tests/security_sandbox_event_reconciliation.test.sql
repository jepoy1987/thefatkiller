begin;
create extension if not exists pgtap;
set local search_path=public,extensions,auth;
select no_plan();
select ok((select relrowsecurity from pg_class where oid='tfk_stripe_sandbox.event_identities'::regclass),'Event identity table RLS enabled');
select ok(not has_table_privilege(r,'tfk_stripe_sandbox.event_identities','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'),'No event identity table privilege: '||r)
 from unnest(array['anon','authenticated','service_role']) r;
select ok(not has_function_privilege(r,'tfk_stripe_sandbox.eligible_now(uuid)','EXECUTE'),'Private fresh eligibility helper denied: '||r)
 from unnest(array['anon','authenticated','service_role']) r;
select ok(exists(select 1 from pg_constraint where conname='receipt_identity_fk' and convalidated and conrelid='tfk_stripe_sandbox.event_receipts'::regclass),'Receipt must match immutable event identity');
select ok(not has_function_privilege(r,'public.tfk_sandbox_claim_event(text,bigint,text,text)','EXECUTE'),'Claim bridge denied: '||r)
 from unnest(array['anon','authenticated']) r;
select ok(has_function_privilege('service_role','public.tfk_sandbox_claim_event(text,bigint,text,text)','EXECUTE'),'Service-only claim bridge preserved');
select ok((select count(*)=0 from tfk_stripe_sandbox.event_identities),'No seeded event identities');
select * from finish();
rollback;
