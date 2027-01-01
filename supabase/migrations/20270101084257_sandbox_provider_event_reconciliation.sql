-- Sandbox only. Existing service RPC contract, no provider network calls,
-- routes, entitlement changes, allowlist activation or hosted configuration.
-- An event accepted for processing pins its immutable identity before any
-- external canonical read. A receipt still means committed snapshot only.
create table tfk_stripe_sandbox.event_identities (
 event_id text primary key check(event_id ~ '^evt_[A-Za-z0-9]{1,180}$'),
 binding_id uuid not null references tfk_stripe_sandbox.bindings(binding_id) on delete cascade,
 customer_id text not null check(customer_id ~ '^cus_[A-Za-z0-9]{1,180}$'),
 subscription_id text not null check(subscription_id ~ '^sub_[A-Za-z0-9]{1,180}$'),
 event_created bigint not null check(event_created > 0 and event_created < 4102444800),
 first_seen_at timestamptz not null default clock_timestamp(),
 unique(event_id,binding_id,customer_id,subscription_id,event_created)
);
create index event_identities_binding_idx on tfk_stripe_sandbox.event_identities(binding_id);
alter table tfk_stripe_sandbox.event_identities enable row level security;
revoke all on tfk_stripe_sandbox.event_identities from public,anon,authenticated,service_role;
-- Preserve existing completed event identities if this is ever reviewed for
-- an upgrade. No existing receipts or membership data are altered.
insert into tfk_stripe_sandbox.event_identities(event_id,binding_id,customer_id,subscription_id,event_created,first_seen_at)
 select event_id,binding_id,customer_id,subscription_id,event_created,recorded_at
 from tfk_stripe_sandbox.event_receipts;
alter table tfk_stripe_sandbox.event_receipts add constraint receipt_identity_fk
 foreign key(event_id,binding_id,customer_id,subscription_id,event_created)
 references tfk_stripe_sandbox.event_identities(event_id,binding_id,customer_id,subscription_id,event_created)
 on delete cascade;

-- Fresh eligibility predicate used only with the lock set already acquired.
-- Billing member lock shares the administrator billing serialization key.
-- The service is still trusted to supply verified canonical test-mode data.
create function tfk_stripe_sandbox.eligible_now(p_user_id uuid) returns boolean
language sql volatile security invoker set search_path='' as $$
 select current_setting('transaction_isolation')='read committed' and
 exists(select 1 from tfk_stripe_sandbox.allowed_users where user_id=p_user_id and enabled and expires_at>clock_timestamp())
 and exists(select 1 from auth.users where id=p_user_id and email_confirmed_at is not null
  and not is_anonymous and (banned_until is null or banned_until<=clock_timestamp()))
 and exists(select 1 from public.profiles where id=p_user_id and onboarding_completed)
 and exists(select 1 from public.user_roles where user_id=p_user_id and role='user')
 and not exists(select 1 from public.user_roles where user_id=p_user_id and role<>'user')
 and not exists(select 1 from private.account_deletions where user_id=p_user_id)
 and not exists(select 1 from public.user_subscriptions us join public.plans p on p.id=us.plan_id
  where us.user_id=p_user_id and (us.provider not in ('internal','manual') or
   (p.code<>'free' and us.status in ('active','trialing')
    and (us.current_period_end is null or us.current_period_end>clock_timestamp())
    and (us.status<>'trialing' or us.trial_ends_at is null or us.trial_ends_at>clock_timestamp()))))
$$;
revoke all on function tfk_stripe_sandbox.eligible_now(uuid) from public,anon,authenticated,service_role;

create or replace function tfk_stripe_sandbox.lock_eligible(p_user_id uuid) returns boolean
language plpgsql security invoker set search_path='' as $$
begin
  if p_user_id is null or current_setting('transaction_isolation')<>'read committed' then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text,0));
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('account:'||p_user_id::text,0));
  perform 1 from tfk_stripe_sandbox.allowed_users
    where user_id=p_user_id and enabled and expires_at>clock_timestamp() for update;
  if not found then return false; end if;
  perform 1 from auth.users where id=p_user_id and email_confirmed_at is not null
    and not is_anonymous and (banned_until is null or banned_until<=clock_timestamp()) for share;
  if not found then return false; end if;
  perform 1 from public.profiles where id=p_user_id and onboarding_completed for share;
  if not found then return false; end if;
  perform 1 from public.user_roles where user_id=p_user_id and role='user' for share;
  if not found or exists(select 1 from public.user_roles where user_id=p_user_id and role<>'user')
    or exists(select 1 from private.account_deletions where user_id=p_user_id) then return false; end if;
  -- Do not bind existing external billing identities or active non-Free plans.
  perform 1 from public.user_subscriptions where user_id=p_user_id for share;
  if exists(select 1 from public.user_subscriptions us join public.plans p on p.id=us.plan_id
    where us.user_id=p_user_id and (us.provider not in ('internal','manual') or
    (p.code<>'free' and us.status in ('active','trialing')
     and (us.current_period_end is null or us.current_period_end>clock_timestamp())
     and (us.status<>'trialing' or us.trial_ends_at is null or us.trial_ends_at>clock_timestamp()))))
    then return false; end if;
  return tfk_stripe_sandbox.eligible_now(p_user_id);
end $$;

create or replace function tfk_stripe_sandbox.lock_claim(p_binding uuid,p_reservation uuid,p_fence uuid,p_kind text)
returns tfk_stripe_sandbox.bindings language plpgsql security invoker set search_path='' as $$
declare b tfk_stripe_sandbox.bindings; u uuid;
begin
  select user_id into u from tfk_stripe_sandbox.bindings where binding_id=p_binding;
  if not found or not tfk_stripe_sandbox.lock_eligible(u) then return null; end if;
  select * into b from tfk_stripe_sandbox.bindings where binding_id=p_binding for update;
  if not found or not tfk_stripe_sandbox.eligible_now(u) or p_reservation is null or p_fence is null
    or b.reservation_id is distinct from p_reservation or b.fence is distinct from p_fence
    or b.claim_kind is distinct from p_kind or b.lease_until is null or b.lease_until<=clock_timestamp()
    then return null; end if;
  return b;
end $$;

create or replace function tfk_stripe_sandbox.claim_checkout(p_user_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare b tfk_stripe_sandbox.bindings;
begin
  if not tfk_stripe_sandbox.lock_eligible(p_user_id) then return jsonb_build_object('state','denied'); end if;
  insert into tfk_stripe_sandbox.bindings(user_id) values(p_user_id) on conflict(user_id) do nothing;
  select * into b from tfk_stripe_sandbox.bindings where user_id=p_user_id for update;
  if not tfk_stripe_sandbox.eligible_now(p_user_id) then return jsonb_build_object('state','denied'); end if;
  if b.lease_until>clock_timestamp() then return jsonb_build_object('state','busy'); end if;
  update tfk_stripe_sandbox.bindings set fence=gen_random_uuid(),lease_until=clock_timestamp()+interval '3 minutes',
    claim_kind='checkout',claim_event_id=null,claim_event_created=null,claim_subscription_id=null
    where user_id=p_user_id returning * into b;
  return jsonb_build_object('state','claimed','bindingId',b.binding_id,'reservationId',b.reservation_id,
    'fence',b.fence,'customerId',b.customer_id,'sessionId',b.session_id,
    'customerFirstAttemptAt',floor(extract(epoch from b.customer_first_attempt_at)*1000)::bigint,
    'checkoutFirstAttemptAt',floor(extract(epoch from b.checkout_first_attempt_at)*1000)::bigint,
    'leaseUntil',floor(extract(epoch from b.lease_until)*1000)::bigint);
end $$;

create or replace function tfk_stripe_sandbox.claim_event(p_event text,p_created bigint,p_customer text,p_subscription text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare b tfk_stripe_sandbox.bindings; e tfk_stripe_sandbox.event_receipts; identity_row tfk_stripe_sandbox.event_identities; u uuid;
begin
  if current_setting('transaction_isolation')<>'read committed' or p_event is null or p_event !~ '^evt_[A-Za-z0-9]{1,180}$' or p_created is null or p_created<=0 or p_created>=4102444800
    or p_customer is null or p_customer !~ '^cus_[A-Za-z0-9]{1,180}$'
    or p_subscription is null or p_subscription !~ '^sub_[A-Za-z0-9]{1,180}$' then return jsonb_build_object('state','denied'); end if;
  select * into e from tfk_stripe_sandbox.event_receipts where event_id=p_event;
  if found then
    return jsonb_build_object('state',case when e.customer_id=p_customer and e.subscription_id=p_subscription and e.event_created=p_created then 'duplicate' else 'denied' end);
  end if;
  select user_id into u from tfk_stripe_sandbox.bindings where customer_id=p_customer;
  if not found then return jsonb_build_object('state','unbound'); end if;
  if not tfk_stripe_sandbox.lock_eligible(u) then return jsonb_build_object('state','denied'); end if;
  select * into b from tfk_stripe_sandbox.bindings where user_id=u for update;
  if not found or b.customer_id is distinct from p_customer or b.session_id is null then return jsonb_build_object('state','unbound'); end if;
  select * into e from tfk_stripe_sandbox.event_receipts where event_id=p_event;
  if found then
    return jsonb_build_object('state',case when e.customer_id=p_customer and e.subscription_id=p_subscription and e.event_created=p_created then 'duplicate' else 'denied' end);
  end if;
  if b.checkout_state='expired' or (b.subscription_id is not null and b.subscription_id<>p_subscription)
    then return jsonb_build_object('state','denied'); end if;
  if not tfk_stripe_sandbox.eligible_now(u) then return jsonb_build_object('state','denied'); end if;
  if b.lease_until>clock_timestamp() then return jsonb_build_object('state','busy'); end if;
  -- Cross-binding event ID collisions serialize on this unique key. An
  -- interrupted or expired attempt leaves a pin but never a success receipt.
  insert into tfk_stripe_sandbox.event_identities(event_id,binding_id,customer_id,subscription_id,event_created)
   values(p_event,b.binding_id,p_customer,p_subscription,p_created) on conflict(event_id) do nothing;
  select * into identity_row from tfk_stripe_sandbox.event_identities where event_id=p_event for share;
  if not found or identity_row.binding_id is distinct from b.binding_id
   or identity_row.customer_id is distinct from p_customer or identity_row.subscription_id is distinct from p_subscription
   or identity_row.event_created is distinct from p_created then return jsonb_build_object('state','denied'); end if;
  -- Catch eligibility expiry while waiting on a cross-binding event key.
  if not tfk_stripe_sandbox.eligible_now(u) then
   raise exception 'Sandbox eligibility changed' using errcode='PZ001';
  end if;
  update tfk_stripe_sandbox.bindings set fence=gen_random_uuid(),lease_until=clock_timestamp()+interval '3 minutes',
    claim_kind='reconcile',claim_event_id=p_event,claim_event_created=p_created,claim_subscription_id=p_subscription
    where user_id=u returning * into b;
  return jsonb_build_object('state','claimed','bindingId',b.binding_id,'reservationId',b.reservation_id,
    'fence',b.fence,'customerId',b.customer_id,'sessionId',b.session_id,'subscriptionId',b.subscription_id,
    'leaseUntil',floor(extract(epoch from b.lease_until)*1000)::bigint);
exception when sqlstate 'PZ001' then return jsonb_build_object('state','denied');
end $$;

create or replace function tfk_stripe_sandbox.record_subscription(p_binding uuid,p_reservation uuid,p_fence uuid,
  p_event text,p_created bigint,p_customer text,p_session text,p_subscription text,p_status text,
  p_period_start timestamptz,p_period_end timestamptz,p_trial_end timestamptz,p_cancel_at_period_end boolean)
returns boolean language plpgsql security definer set search_path='' as $$
declare b tfk_stripe_sandbox.bindings;
begin
  b:=tfk_stripe_sandbox.lock_claim(p_binding,p_reservation,p_fence,'reconcile');
  if b.binding_id is null or b.claim_event_id is distinct from p_event or b.claim_event_created is distinct from p_created
    or b.customer_id is distinct from p_customer or b.session_id is distinct from p_session
    or b.claim_subscription_id is distinct from p_subscription or b.checkout_state='expired'
    or (b.subscription_id is not null and b.subscription_id is distinct from p_subscription)
    or p_status is null or p_status not in ('active','trialing','past_due','canceled','expired','incomplete')
    or p_period_start is null or p_period_end is null or not isfinite(p_period_start) or not isfinite(p_period_end)
    or p_period_end<=p_period_start or p_cancel_at_period_end is null
    or (p_trial_end is not null and not isfinite(p_trial_end)) or (p_status='trialing' and p_trial_end is null) then return false; end if;
  -- Canceled is terminal for the same Stripe subscription. Do not block
  -- recovery from normalized expired (which also represents unpaid/paused).
  if b.subscription_status='canceled' and p_status<>'canceled' then return false; end if;
  if not exists(select 1 from tfk_stripe_sandbox.event_identities i where i.event_id=p_event
   and i.binding_id=p_binding and i.customer_id=p_customer and i.subscription_id=p_subscription
   and i.event_created=p_created) then return false; end if;
  insert into tfk_stripe_sandbox.event_receipts(event_id,binding_id,customer_id,subscription_id,event_created)
    values(p_event,p_binding,p_customer,p_subscription,p_created);
  update tfk_stripe_sandbox.bindings set checkout_state='complete',subscription_id=p_subscription,subscription_status=p_status,
    period_start=p_period_start,period_end=p_period_end,trial_end=p_trial_end,cancel_at_period_end=p_cancel_at_period_end,
    fence=null,lease_until=null,claim_kind=null,claim_event_id=null,claim_event_created=null,claim_subscription_id=null
    where binding_id=p_binding;
  -- The subscription unique index can block after the first lease check.
  -- A late failure rolls back both provisional receipt and snapshot.
  if b.lease_until<=clock_timestamp() or not tfk_stripe_sandbox.eligible_now(b.user_id) then
   raise exception 'Sandbox authorization or lease expired' using errcode='PZ001';
  end if;
  return true;
exception when unique_violation or sqlstate 'PZ001' then return false;
end $$;

-- CREATE OR REPLACE retains all pre-existing ACLs. Explicitly revoke the
-- new helper above; existing fixed service-only bridge remains unchanged.
