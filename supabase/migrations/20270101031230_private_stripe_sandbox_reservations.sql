-- Owner-maintenance staging preparation only. No exposed/API schema, no seed
-- allowlist, no provider integration and NO writes to public.user_subscriptions
-- or any other existing table. Never activate these functions in production.
create schema tfk_stripe_sandbox;
revoke all on schema tfk_stripe_sandbox from public, anon, authenticated, service_role;
grant usage on schema tfk_stripe_sandbox to service_role;

create table tfk_stripe_sandbox.allowed_users (
  user_id uuid primary key references auth.users(id) on delete cascade,
  enabled boolean not null default false,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create table tfk_stripe_sandbox.bindings (
  user_id uuid primary key references tfk_stripe_sandbox.allowed_users(user_id) on delete cascade,
  binding_id uuid not null unique default gen_random_uuid(),
  reservation_id uuid not null unique default gen_random_uuid(),
  customer_id text unique check(customer_id ~ '^cus_[A-Za-z0-9]{1,180}$'),
  session_id text unique check(session_id ~ '^cs_test_[A-Za-z0-9]{1,180}$'),
  subscription_id text unique check(subscription_id ~ '^sub_[A-Za-z0-9]{1,180}$'),
  customer_first_attempt_at timestamptz not null default clock_timestamp(),
  checkout_first_attempt_at timestamptz not null default clock_timestamp(),
  checkout_state text not null default 'reserved' check(checkout_state in ('reserved','open','complete','expired')),
  checkout_expires_at timestamptz,
  subscription_status text check(subscription_status in ('active','trialing','past_due','canceled','expired','incomplete')),
  period_start timestamptz,
  period_end timestamptz,
  trial_end timestamptz,
  cancel_at_period_end boolean,
  fence uuid,
  lease_until timestamptz,
  claim_kind text check(claim_kind in ('checkout','reconcile')),
  claim_event_id text check(claim_event_id ~ '^evt_[A-Za-z0-9]{1,180}$'),
  claim_event_created bigint,
  claim_subscription_id text check(claim_subscription_id ~ '^sub_[A-Za-z0-9]{1,180}$'),
  check(session_id is null or customer_id is not null),
  check(subscription_id is null or session_id is not null),
  check(checkout_state='reserved' or session_id is not null),
  check((checkout_state='complete')=(subscription_id is not null)),
  check((fence is null and lease_until is null and claim_kind is null) or (fence is not null and lease_until is not null and claim_kind is not null)),
  check((claim_kind='reconcile' and claim_event_id is not null and claim_event_created is not null and claim_subscription_id is not null)
        or (claim_kind is distinct from 'reconcile' and claim_event_id is null and claim_event_created is null and claim_subscription_id is null)),
  check(subscription_status is null or (subscription_id is not null and period_start is not null and period_end > period_start and cancel_at_period_end is not null)),
  check(subscription_status is distinct from 'trialing' or trial_end is not null)
);
create table tfk_stripe_sandbox.event_receipts (
  event_id text primary key check(event_id ~ '^evt_[A-Za-z0-9]{1,180}$'),
  binding_id uuid not null references tfk_stripe_sandbox.bindings(binding_id) on delete cascade,
  customer_id text not null check(customer_id ~ '^cus_[A-Za-z0-9]{1,180}$'),
  subscription_id text not null check(subscription_id ~ '^sub_[A-Za-z0-9]{1,180}$'),
  event_created bigint not null check(event_created > 0 and event_created < 4102444800),
  recorded_at timestamptz not null default clock_timestamp()
);
create index event_receipts_binding_idx on tfk_stripe_sandbox.event_receipts(binding_id);

alter table tfk_stripe_sandbox.allowed_users enable row level security;
alter table tfk_stripe_sandbox.bindings enable row level security;
alter table tfk_stripe_sandbox.event_receipts enable row level security;
revoke all on all tables in schema tfk_stripe_sandbox from public, anon, authenticated, service_role;

-- Lock ordering: the existing account-deletion advisory lock, allowlist row,
-- account/profile/role records, then binding. The allowlist is owner-managed;
-- this initial implementation supports only a synthetic, existing Free user.
-- Even recorded sandbox subscription states cannot change application access.
create function tfk_stripe_sandbox.lock_eligible(p_user_id uuid) returns boolean
language plpgsql security invoker set search_path='' as $$
begin
  if p_user_id is null then return false; end if;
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
  return true;
end $$;

create function tfk_stripe_sandbox.claim_checkout(p_user_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare b tfk_stripe_sandbox.bindings;
begin
  if not tfk_stripe_sandbox.lock_eligible(p_user_id) then return jsonb_build_object('state','denied'); end if;
  insert into tfk_stripe_sandbox.bindings(user_id) values(p_user_id) on conflict(user_id) do nothing;
  select * into b from tfk_stripe_sandbox.bindings where user_id=p_user_id for update;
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

-- Future caller passes only the claim returned by the store. Every write
-- locks the same user and checks the current reservation, kind, fence and lease.
create function tfk_stripe_sandbox.lock_claim(p_binding uuid,p_reservation uuid,p_fence uuid,p_kind text)
returns tfk_stripe_sandbox.bindings language plpgsql security invoker set search_path='' as $$
declare b tfk_stripe_sandbox.bindings; u uuid;
begin
  select user_id into u from tfk_stripe_sandbox.bindings where binding_id=p_binding;
  if not found or not tfk_stripe_sandbox.lock_eligible(u) then return null; end if;
  select * into b from tfk_stripe_sandbox.bindings where binding_id=p_binding for update;
  if not found or p_reservation is null or p_fence is null
    or b.reservation_id is distinct from p_reservation or b.fence is distinct from p_fence
    or b.claim_kind is distinct from p_kind or b.lease_until is null or b.lease_until<=clock_timestamp()
    then return null; end if;
  return b;
end $$;

create function tfk_stripe_sandbox.attach_customer(p_binding uuid,p_reservation uuid,p_fence uuid,p_customer text)
returns boolean language plpgsql security definer set search_path='' as $$
declare b tfk_stripe_sandbox.bindings;
begin
  b:=tfk_stripe_sandbox.lock_claim(p_binding,p_reservation,p_fence,'checkout');
  if b.binding_id is null or p_customer is null or p_customer !~ '^cus_[A-Za-z0-9]{1,180}$'
    or (b.customer_id is not null and b.customer_id<>p_customer) then return false; end if;
  update tfk_stripe_sandbox.bindings set customer_id=p_customer where binding_id=p_binding;
  return true;
exception when unique_violation then return false;
end $$;

create function tfk_stripe_sandbox.attach_session(p_binding uuid,p_reservation uuid,p_fence uuid,p_session text)
returns boolean language plpgsql security definer set search_path='' as $$
declare b tfk_stripe_sandbox.bindings;
begin
  b:=tfk_stripe_sandbox.lock_claim(p_binding,p_reservation,p_fence,'checkout');
  if b.binding_id is null or b.customer_id is null or p_session is null or p_session !~ '^cs_test_[A-Za-z0-9]{1,180}$'
    or (b.session_id is not null and b.session_id<>p_session) then return false; end if;
  update tfk_stripe_sandbox.bindings set session_id=p_session where binding_id=p_binding;
  return true;
exception when unique_violation then return false;
end $$;

create function tfk_stripe_sandbox.record_checkout(p_binding uuid,p_reservation uuid,p_fence uuid,p_session text,
  p_state text,p_expires_at timestamptz,p_subscription text)
returns boolean language plpgsql security definer set search_path='' as $$
declare b tfk_stripe_sandbox.bindings;
begin
  b:=tfk_stripe_sandbox.lock_claim(p_binding,p_reservation,p_fence,'checkout');
  if b.binding_id is null or b.session_id is null or b.session_id is distinct from p_session
    or p_state is null or p_state not in ('open','complete','expired') or p_expires_at is null or not isfinite(p_expires_at)
    or (p_state='open' and p_expires_at<=clock_timestamp())
    or (p_state='complete' and (p_subscription is null or p_subscription !~ '^sub_[A-Za-z0-9]{1,180}$'))
    or (p_state<>'complete' and p_subscription is not null)
    or (b.checkout_state in ('complete','expired') and b.checkout_state<>p_state)
    or (b.subscription_id is not null and b.subscription_id is distinct from p_subscription) then return false; end if;
  update tfk_stripe_sandbox.bindings set checkout_state=p_state,checkout_expires_at=p_expires_at,subscription_id=p_subscription,
    fence=null,lease_until=null,claim_kind=null where binding_id=p_binding;
  return true;
exception when unique_violation then return false;
end $$;

create function tfk_stripe_sandbox.claim_event(p_event text,p_created bigint,p_customer text,p_subscription text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare b tfk_stripe_sandbox.bindings; e tfk_stripe_sandbox.event_receipts; u uuid;
begin
  if p_event is null or p_event !~ '^evt_[A-Za-z0-9]{1,180}$' or p_created is null or p_created<=0 or p_created>=4102444800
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
  if b.lease_until>clock_timestamp() then return jsonb_build_object('state','busy'); end if;
  update tfk_stripe_sandbox.bindings set fence=gen_random_uuid(),lease_until=clock_timestamp()+interval '3 minutes',
    claim_kind='reconcile',claim_event_id=p_event,claim_event_created=p_created,claim_subscription_id=p_subscription
    where user_id=u returning * into b;
  return jsonb_build_object('state','claimed','bindingId',b.binding_id,'reservationId',b.reservation_id,
    'fence',b.fence,'customerId',b.customer_id,'sessionId',b.session_id,'subscriptionId',b.subscription_id,
    'leaseUntil',floor(extract(epoch from b.lease_until)*1000)::bigint);
end $$;

-- Caller must have fetched canonical completed checkout + current subscription
-- with the test-mode adapter. Receipt plus snapshot are one atomic commit.
create function tfk_stripe_sandbox.record_subscription(p_binding uuid,p_reservation uuid,p_fence uuid,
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
  insert into tfk_stripe_sandbox.event_receipts(event_id,binding_id,customer_id,subscription_id,event_created)
    values(p_event,p_binding,p_customer,p_subscription,p_created);
  update tfk_stripe_sandbox.bindings set checkout_state='complete',subscription_id=p_subscription,subscription_status=p_status,
    period_start=p_period_start,period_end=p_period_end,trial_end=p_trial_end,cancel_at_period_end=p_cancel_at_period_end,
    fence=null,lease_until=null,claim_kind=null,claim_event_id=null,claim_event_created=null,claim_subscription_id=null
    where binding_id=p_binding;
  return true;
exception when unique_violation then return false;
end $$;

-- No browser-accessible RPC, no table grants and no exposed schema change.
-- Only a future explicitly authorized service repository may call these.
revoke all on all functions in schema tfk_stripe_sandbox from public, anon, authenticated, service_role;
grant execute on function tfk_stripe_sandbox.claim_checkout(uuid) to service_role;
grant execute on function tfk_stripe_sandbox.attach_customer(uuid,uuid,uuid,text) to service_role;
grant execute on function tfk_stripe_sandbox.attach_session(uuid,uuid,uuid,text) to service_role;
grant execute on function tfk_stripe_sandbox.record_checkout(uuid,uuid,uuid,text,text,timestamptz,text) to service_role;
grant execute on function tfk_stripe_sandbox.claim_event(text,bigint,text,text) to service_role;
grant execute on function tfk_stripe_sandbox.record_subscription(uuid,uuid,uuid,text,bigint,text,text,text,text,timestamptz,timestamptz,timestamptz,boolean) to service_role;
