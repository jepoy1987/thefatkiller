-- STAGING ONLY. Replace the three placeholder UUIDs with approved synthetic
-- Free, Premium and Coach account UUIDs. No production or customer accounts.
-- Execute this entire script as one transaction; never remove ROLLBACK.
-- Defaults cannot run against real accounts; no provider calls or app changes.
begin;
set local tfk_test.free_user='00000000-0000-4000-8000-000000000001';
set local tfk_test.premium_user='00000000-0000-4000-8000-000000000002';
set local tfk_test.coach_user='00000000-0000-4000-8000-000000000003';
do $$
declare f uuid:=current_setting('tfk_test.free_user')::uuid;
        p uuid:=current_setting('tfk_test.premium_user')::uuid;
        c uuid:=current_setting('tfk_test.coach_user')::uuid;
begin
  if f=p or p=c or f=c then raise exception 'Synthetic fixtures must be distinct'; end if;
  if not exists(select 1 from auth.users where id=f and lower(email) like '%+tfk-free@%')
    or not exists(select 1 from auth.users where id=p and lower(email) like '%+tfk-premium@%')
    or not exists(select 1 from auth.users where id=c and lower(email) like '%+tfk-coach@%') then raise exception 'Expected explicit synthetic aliases'; end if;
  if exists(select 1 from tfk_stripe_sandbox.allowed_users) or exists(select 1 from tfk_stripe_sandbox.bindings)
    or exists(select 1 from tfk_stripe_sandbox.event_receipts) then raise exception 'Expected disabled empty staging store'; end if;
  if has_schema_privilege('anon','tfk_stripe_sandbox','USAGE') or has_schema_privilege('authenticated','tfk_stripe_sandbox','USAGE')
    or not has_schema_privilege('service_role','tfk_stripe_sandbox','USAGE') then raise exception 'Unexpected schema grants'; end if;
  if exists(select 1 from pg_class t join pg_namespace n on n.oid=t.relnamespace where n.nspname='tfk_stripe_sandbox'
    and t.relkind='r' and (not t.relrowsecurity or has_table_privilege('anon',t.oid,'SELECT,INSERT,UPDATE,DELETE')
    or has_table_privilege('authenticated',t.oid,'SELECT,INSERT,UPDATE,DELETE')
    or has_table_privilege('service_role',t.oid,'SELECT,INSERT,UPDATE,DELETE'))) then raise exception 'Unexpected table grants or RLS'; end if;
  if exists(select 1 from pg_proc f join pg_namespace n on n.oid=f.pronamespace where n.nspname='tfk_stripe_sandbox'
    and (has_function_privilege('anon',f.oid,'EXECUTE') or has_function_privilege('authenticated',f.oid,'EXECUTE')
    or (f.proname in ('lock_eligible','lock_claim') and has_function_privilege('service_role',f.oid,'EXECUTE'))
    or (f.proname not in ('lock_eligible','lock_claim') and not has_function_privilege('service_role',f.oid,'EXECUTE'))))
    then raise exception 'Unexpected callable functions'; end if;
  perform set_config('tfk_test.before_subscriptions',(select md5(coalesce(string_agg(to_jsonb(s)::text,',' order by s.id),'')) from public.user_subscriptions s where user_id in (f,p,c)),true);
  perform set_config('tfk_test.assertions','6',true);
end $$;
set local role service_role;
do $$
begin
  if tfk_stripe_sandbox.claim_checkout(current_setting('tfk_test.free_user')::uuid)->>'state' is distinct from 'denied'
    then raise exception 'No allowlist must deny'; end if;
  perform set_config('tfk_test.assertions',(current_setting('tfk_test.assertions')::int+1)::text,true);
end $$;
reset role;
insert into tfk_stripe_sandbox.allowed_users(user_id,enabled,expires_at)
  values(current_setting('tfk_test.free_user')::uuid,true,clock_timestamp()+interval '1 hour'),
        (current_setting('tfk_test.premium_user')::uuid,true,clock_timestamp()+interval '1 hour'),
        (current_setting('tfk_test.coach_user')::uuid,true,clock_timestamp()+interval '1 hour');
set local role service_role;
do $$
declare f uuid:=current_setting('tfk_test.free_user')::uuid;
        p uuid:=current_setting('tfk_test.premium_user')::uuid;
        c uuid:=current_setting('tfk_test.coach_user')::uuid;
        claim jsonb; again jsonb; evt jsonb; newevt jsonb;
        b uuid; r uuid; fence uuid; nextf uuid;
        start timestamptz:=clock_timestamp()-interval '1 day';
        finish timestamptz:=clock_timestamp()+interval '1 day';
        t bigint:=floor(extract(epoch from clock_timestamp()))::bigint;
begin
  if current_user<>'service_role' then raise exception 'Wrong test role'; end if;
  if tfk_stripe_sandbox.claim_checkout(p)->>'state' is distinct from 'denied' then raise exception 'Existing Premium denied'; end if;
  if tfk_stripe_sandbox.claim_checkout(c)->>'state' is distinct from 'denied' then raise exception 'Coach denied'; end if;
  claim:=tfk_stripe_sandbox.claim_checkout(f);
  if claim->>'state' is distinct from 'claimed' then raise exception 'Free allowlisted claim denied'; end if;
  b:=(claim->>'bindingId')::uuid; r:=(claim->>'reservationId')::uuid; fence:=(claim->>'fence')::uuid;
  if tfk_stripe_sandbox.claim_checkout(f)->>'state' is distinct from 'busy' then raise exception 'Second checkout claim not busy'; end if;
  if tfk_stripe_sandbox.attach_customer(b,r,gen_random_uuid(),'cus_testfixture') then raise exception 'Wrong fence accepted'; end if;
  if tfk_stripe_sandbox.attach_session(b,r,fence,'cs_test_fixture') then raise exception 'Session before customer accepted'; end if;
  if not tfk_stripe_sandbox.attach_customer(b,r,fence,'cus_testfixture') then raise exception 'Customer attach failed'; end if;
  if not tfk_stripe_sandbox.attach_customer(b,r,fence,'cus_testfixture') then raise exception 'Customer replay failed'; end if;
  if tfk_stripe_sandbox.attach_customer(b,r,fence,'cus_foreign') then raise exception 'Customer replacement accepted'; end if;
  if tfk_stripe_sandbox.attach_session(b,r,fence,'cs_live_fixture') then raise exception 'Live session accepted'; end if;
  if not tfk_stripe_sandbox.attach_session(b,r,fence,'cs_test_fixture') then raise exception 'Session attach failed'; end if;
  if tfk_stripe_sandbox.attach_session(b,r,fence,'cs_test_foreign') then raise exception 'Session replacement accepted'; end if;
  if tfk_stripe_sandbox.claim_event('evt_fixture',t,'cus_testfixture','sub_fixture')->>'state' is distinct from 'busy' then raise exception 'Checkout/reconciliation fence not shared'; end if;
  if tfk_stripe_sandbox.record_checkout(b,r,fence,'cs_test_foreign','open',finish,null) then raise exception 'Foreign session accepted'; end if;
  if tfk_stripe_sandbox.record_checkout(b,r,fence,'cs_test_fixture','open',start,null) then raise exception 'Expired open session accepted'; end if;
  if not tfk_stripe_sandbox.record_checkout(b,r,fence,'cs_test_fixture','open',finish,null) then raise exception 'Canonical open record failed'; end if;
  again:=tfk_stripe_sandbox.claim_checkout(f);
  if again->>'state' is distinct from 'claimed' or again->>'bindingId' is distinct from claim->>'bindingId'
    or again->>'reservationId' is distinct from claim->>'reservationId'
    or again->>'customerFirstAttemptAt' is distinct from claim->>'customerFirstAttemptAt'
    or again->>'checkoutFirstAttemptAt' is distinct from claim->>'checkoutFirstAttemptAt'
    or again->>'sessionId' is distinct from 'cs_test_fixture' or again->>'fence'=claim->>'fence' then raise exception 'Immutable replay identifiers/timestamps not preserved'; end if;
  nextf:=(again->>'fence')::uuid;
  if tfk_stripe_sandbox.record_checkout(b,r,fence,'cs_test_fixture','open',finish,null) then raise exception 'Old fence accepted'; end if;
  if not tfk_stripe_sandbox.record_checkout(b,r,nextf,'cs_test_fixture','open',finish,null) then raise exception 'Replayed open record failed'; end if;
  if tfk_stripe_sandbox.claim_event('evt_foreign',t,'cus_unbound','sub_fixture')->>'state' is distinct from 'unbound' then raise exception 'Unbound event not held'; end if;
  evt:=tfk_stripe_sandbox.claim_event('evt_fixture',t,'cus_testfixture','sub_fixture');
  if evt->>'state' is distinct from 'claimed' or evt->>'bindingId' is distinct from claim->>'bindingId' then raise exception 'Bound event claim failed'; end if;
  if tfk_stripe_sandbox.claim_checkout(f)->>'state' is distinct from 'busy' then raise exception 'Reconciliation does not fence checkout'; end if;
  fence:=(evt->>'fence')::uuid;
  if tfk_stripe_sandbox.record_subscription(b,r,fence,'evt_other',t,'cus_testfixture','cs_test_fixture','sub_fixture','active',start,finish,null,false)
    then raise exception 'Unclaimed event accepted'; end if;
  if tfk_stripe_sandbox.record_subscription(b,r,fence,'evt_fixture',t,'cus_testfixture','cs_test_fixture','sub_foreign','active',start,finish,null,false)
    then raise exception 'Foreign subscription accepted'; end if;
  if tfk_stripe_sandbox.record_subscription(b,r,fence,'evt_fixture',t,'cus_testfixture','cs_test_fixture','sub_fixture','trialing',start,finish,null,false)
    then raise exception 'Missing trial end accepted'; end if;
  if not tfk_stripe_sandbox.record_subscription(b,r,fence,'evt_fixture',t,'cus_testfixture','cs_test_fixture','sub_fixture','active',start,finish,null,false)
    then raise exception 'Canonical event receipt/state failed'; end if;
  if tfk_stripe_sandbox.claim_event('evt_fixture',t,'cus_testfixture','sub_fixture')->>'state' is distinct from 'duplicate'
    then raise exception 'Processed event replay not duplicate'; end if;
  if tfk_stripe_sandbox.claim_event('evt_fixture',t,'cus_testfixture','sub_foreign')->>'state' is distinct from 'denied'
    then raise exception 'Conflicting event ID accepted'; end if;
  if tfk_stripe_sandbox.claim_event('evt_foreignsub',t,'cus_testfixture','sub_foreign')->>'state' is distinct from 'denied'
    then raise exception 'Foreign subscription claim accepted'; end if;
  newevt:=tfk_stripe_sandbox.claim_event('evt_older',t-10,'cus_testfixture','sub_fixture');
  if newevt->>'state' is distinct from 'claimed' then raise exception 'Out-of-order canonical refresh blocked'; end if;
  if not tfk_stripe_sandbox.record_subscription(b,r,(newevt->>'fence')::uuid,'evt_older',t-10,'cus_testfixture','cs_test_fixture','sub_fixture','canceled',start,finish,null,false)
    then raise exception 'Canonical cancellation record failed'; end if;
  again:=tfk_stripe_sandbox.claim_checkout(f);
  if again->>'state' is distinct from 'claimed' then raise exception 'Completed reservation lookup blocked'; end if;
  fence:=(again->>'fence')::uuid;
  if tfk_stripe_sandbox.record_checkout(b,r,fence,'cs_test_fixture','open',finish,null) then raise exception 'Completed reservation reopened'; end if;
  if not tfk_stripe_sandbox.record_checkout(b,r,fence,'cs_test_fixture','complete',finish,'sub_fixture') then raise exception 'Complete canonical record failed'; end if;
  again:=tfk_stripe_sandbox.claim_checkout(f);
  if again->>'state' is distinct from 'claimed' then raise exception 'Final lease claim failed'; end if;
  perform set_config('tfk_test.last_claim',again::text,true);
  perform set_config('tfk_test.assertions',(current_setting('tfk_test.assertions')::int+36)::text,true);
end $$;
reset role;
update tfk_stripe_sandbox.allowed_users set enabled=false where user_id=current_setting('tfk_test.free_user')::uuid;
set local role service_role;
do $$
declare cl jsonb:=current_setting('tfk_test.last_claim')::jsonb;
begin
  if tfk_stripe_sandbox.record_checkout((cl->>'bindingId')::uuid,(cl->>'reservationId')::uuid,(cl->>'fence')::uuid,'cs_test_fixture','complete',clock_timestamp()+interval '1 hour','sub_fixture') then raise exception 'Revoked allowlist did not stop write'; end if;
  if tfk_stripe_sandbox.claim_checkout(current_setting('tfk_test.free_user')::uuid)->>'state' is distinct from 'denied' then raise exception 'Revoked allowlist did not deny claim'; end if;
end $$;
reset role;
update tfk_stripe_sandbox.allowed_users set enabled=true where user_id=current_setting('tfk_test.free_user')::uuid;
update tfk_stripe_sandbox.bindings set lease_until=clock_timestamp()-interval '1 second' where user_id=current_setting('tfk_test.free_user')::uuid;
set local role service_role;
do $$
declare cl jsonb:=current_setting('tfk_test.last_claim')::jsonb; replacement jsonb;
begin
  if tfk_stripe_sandbox.record_checkout((cl->>'bindingId')::uuid,(cl->>'reservationId')::uuid,(cl->>'fence')::uuid,'cs_test_fixture','complete',clock_timestamp()+interval '1 hour','sub_fixture') then raise exception 'Expired lease accepted'; end if;
  replacement:=tfk_stripe_sandbox.claim_checkout(current_setting('tfk_test.free_user')::uuid);
  if replacement->>'state' is distinct from 'claimed' or replacement->>'bindingId' is distinct from cl->>'bindingId'
    or replacement->>'reservationId' is distinct from cl->>'reservationId' or replacement->>'fence'=cl->>'fence' then raise exception 'Expired lease recovery changed durable identity'; end if;
end $$;
reset role;
do $$
declare f uuid:=current_setting('tfk_test.free_user')::uuid; p uuid:=current_setting('tfk_test.premium_user')::uuid; c uuid:=current_setting('tfk_test.coach_user')::uuid;
begin
  if (select count(*) from tfk_stripe_sandbox.bindings)<>1 or (select count(*) from tfk_stripe_sandbox.event_receipts)<>2 then raise exception 'Unexpected binding/receipt count'; end if;
  if (select subscription_status from tfk_stripe_sandbox.bindings where user_id=f) is distinct from 'canceled' then raise exception 'Stored canonical cancellation lost'; end if;
  if (select md5(coalesce(string_agg(to_jsonb(s)::text,',' order by s.id),'')) from public.user_subscriptions s where user_id in (f,p,c))
    is distinct from current_setting('tfk_test.before_subscriptions') then raise exception 'Application membership changed'; end if;
  perform set_config('tfk_test.assertions',(current_setting('tfk_test.assertions')::int+7)::text,true);
end $$;
select current_setting('tfk_test.assertions')::int as assertions_passed, true as app_membership_unchanged, true as rollback_required;

rollback;
