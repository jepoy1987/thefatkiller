-- Private sandbox retry/recovery state. No scheduling, entitlement writes,
-- provider calls, billing activation, or live infrastructure changes.
create table tfk_stripe_sandbox.recovery_jobs (
 event_id text primary key references tfk_stripe_sandbox.event_identities(event_id) on delete cascade,
 state text not null default 'pending' check(state in ('pending','running','retry','dead','completed')),
 attempts integer not null default 0 check(attempts between 0 and 6),
 replay_count integer not null default 0 check(replay_count between 0 and 1),
 attempt_fence uuid,
 next_attempt_at timestamptz not null default clock_timestamp(),
 updated_at timestamptz not null default clock_timestamp(),
 finished_at timestamptz,
 last_failure text check(last_failure in ('provider_unavailable','canonical_mismatch','storage_rejected','worker_error','lease_expired')),
 check(attempts<=5+replay_count),
 check((state='running')=(attempt_fence is not null)),
 check((state in ('dead','completed'))=(finished_at is not null)),
 check(state<>'running' or attempts>0)
);
create index recovery_jobs_due_idx on tfk_stripe_sandbox.recovery_jobs(next_attempt_at,event_id)
 where state in ('pending','retry','running');
create index recovery_jobs_finished_idx on tfk_stripe_sandbox.recovery_jobs(finished_at,event_id)
 where state='completed';
create table tfk_stripe_sandbox.recovery_replay_audit (
 event_id text primary key references tfk_stripe_sandbox.event_identities(event_id) on delete cascade,
 binding_id uuid not null references tfk_stripe_sandbox.bindings(binding_id) on delete cascade,
 requested_at timestamptz not null default clock_timestamp(),
 database_operator text not null,
 reason text not null check(reason in ('provider_recovered','operator_verified','temporary_failure_resolved'))
);
create index recovery_replay_audit_binding_idx on tfk_stripe_sandbox.recovery_replay_audit(binding_id);
alter table tfk_stripe_sandbox.recovery_jobs enable row level security;
alter table tfk_stripe_sandbox.recovery_replay_audit enable row level security;
revoke all on tfk_stripe_sandbox.recovery_jobs,tfk_stripe_sandbox.recovery_replay_audit
 from public,anon,authenticated,service_role;

-- Preserve already-processed receipts; only unprocessed pinned IDs need jobs.
-- Existing in-flight reconciliation leases count as one attempt, with the
-- existing fence, so rollout does not silently double-claim an event.
insert into tfk_stripe_sandbox.recovery_jobs(event_id,state,attempts,attempt_fence,next_attempt_at)
 select i.event_id,
 case when b.claim_kind='reconcile' and b.claim_event_id=i.event_id then 'running' else 'pending' end,
 case when b.claim_kind='reconcile' and b.claim_event_id=i.event_id then 1 else 0 end,
 case when b.claim_kind='reconcile' and b.claim_event_id=i.event_id then b.fence else null end,
 case when b.claim_kind='reconcile' and b.claim_event_id=i.event_id then b.lease_until else clock_timestamp() end
 from tfk_stripe_sandbox.event_identities i join tfk_stripe_sandbox.bindings b on b.binding_id=i.binding_id
 where not exists(select 1 from tfk_stripe_sandbox.event_receipts e where e.event_id=i.event_id);

create or replace function tfk_stripe_sandbox.claim_event(p_event text,p_created bigint,p_customer text,p_subscription text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare b tfk_stripe_sandbox.bindings; e tfk_stripe_sandbox.event_receipts; identity_row tfk_stripe_sandbox.event_identities; j tfk_stripe_sandbox.recovery_jobs; u uuid;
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
  -- Lock ordering remains billing member -> account -> binding -> event -> job.
  insert into tfk_stripe_sandbox.recovery_jobs(event_id) values(p_event) on conflict(event_id) do nothing;
  select * into j from tfk_stripe_sandbox.recovery_jobs where event_id=p_event for update;
  if not tfk_stripe_sandbox.eligible_now(u) then
   raise exception 'Sandbox eligibility changed' using errcode='PZ001';
  end if;
  if j.state in ('dead','completed') then return jsonb_build_object('state','denied'); end if;
  if j.state='retry' and j.next_attempt_at>clock_timestamp() then return jsonb_build_object('state','busy'); end if;
  -- A crashed worker's three-minute lease is itself the minimum wait.
  -- Busy deliveries and failed/denied claims never consume attempts.
  if j.attempts>=5+j.replay_count then
   update tfk_stripe_sandbox.recovery_jobs set state='dead',attempt_fence=null,
    last_failure=coalesce(last_failure,'lease_expired'),finished_at=clock_timestamp(),updated_at=clock_timestamp()
    where event_id=p_event;
   return jsonb_build_object('state','denied');
  end if;
  update tfk_stripe_sandbox.bindings set fence=gen_random_uuid(),lease_until=clock_timestamp()+interval '3 minutes',
    claim_kind='reconcile',claim_event_id=p_event,claim_event_created=p_created,claim_subscription_id=p_subscription
    where user_id=u returning * into b;
  update tfk_stripe_sandbox.recovery_jobs set state='running',attempts=attempts+1,
   attempt_fence=b.fence,next_attempt_at=b.lease_until,updated_at=clock_timestamp(),
   last_failure=case when j.state='running' then 'lease_expired' else last_failure end
   where event_id=p_event;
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
  perform 1 from tfk_stripe_sandbox.recovery_jobs where event_id=p_event and state='running'
    and attempt_fence=p_fence for update;
  if not found then return false; end if;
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
  update tfk_stripe_sandbox.recovery_jobs set state='completed',attempt_fence=null,
   finished_at=clock_timestamp(),updated_at=clock_timestamp(),last_failure=null
   where event_id=p_event;
  return true;
exception when unique_violation or sqlstate 'PZ001' then return false;
end $$;

-- Trusted worker failure acknowledgement, never a payment acknowledgement.
-- Only the current lease/fence can release a claim or schedule another try.
create function tfk_stripe_sandbox.fail_event(p_binding uuid,p_reservation uuid,p_fence uuid,p_event text,p_failure text)
returns boolean language plpgsql security definer set search_path='' as $$
declare b tfk_stripe_sandbox.bindings; j tfk_stripe_sandbox.recovery_jobs; delay_seconds int;
begin
 if p_failure is null or p_failure not in ('provider_unavailable','canonical_mismatch','storage_rejected','worker_error')
  then return false; end if;
 b:=tfk_stripe_sandbox.lock_claim(p_binding,p_reservation,p_fence,'reconcile');
 if b.binding_id is null or b.claim_event_id is distinct from p_event then return false; end if;
 select * into j from tfk_stripe_sandbox.recovery_jobs
  where event_id=p_event and state='running' and attempt_fence=p_fence for update;
 if not found or b.lease_until<=clock_timestamp() or not tfk_stripe_sandbox.eligible_now(b.user_id) then return false; end if;
 delay_seconds:=case j.attempts when 1 then 60 when 2 then 300 when 3 then 900 else 3600 end;
 update tfk_stripe_sandbox.recovery_jobs set
  state=case when j.attempts>=5+j.replay_count then 'dead' else 'retry' end,
  attempt_fence=null,next_attempt_at=clock_timestamp()+make_interval(secs=>delay_seconds),
  finished_at=case when j.attempts>=5+j.replay_count then clock_timestamp() else null end,
  last_failure=p_failure,updated_at=clock_timestamp()
  where event_id=p_event;
 update tfk_stripe_sandbox.bindings set fence=null,lease_until=null,claim_kind=null,
  claim_event_id=null,claim_event_created=null,claim_subscription_id=null where binding_id=p_binding;
 return true;
end $$;

-- One job per tick; select a candidate without taking a job lock first.
-- Claim_event rechecks and locks in canonical order, so workers cannot
-- double-claim. No scan of raw payloads, no scheduler or network access.
create function tfk_stripe_sandbox.claim_due_event() returns jsonb
language plpgsql security definer set search_path='' as $$
declare i tfk_stripe_sandbox.event_identities; c jsonb;
begin
 if current_setting('transaction_isolation')<>'read committed' then return jsonb_build_object('state','denied'); end if;
 select e.* into i from tfk_stripe_sandbox.recovery_jobs j
  join tfk_stripe_sandbox.event_identities e on e.event_id=j.event_id
  join tfk_stripe_sandbox.bindings b on b.binding_id=e.binding_id
  where j.state in ('pending','retry','running')
   and (j.state='running' or j.next_attempt_at<=clock_timestamp())
   and (b.lease_until is null or b.lease_until<=clock_timestamp())
   and b.checkout_state<>'expired' and b.session_id is not null
   and (b.subscription_id is null or b.subscription_id=e.subscription_id)
   and tfk_stripe_sandbox.eligible_now(b.user_id)
  order by j.next_attempt_at,j.event_id limit 1;
 if not found then return jsonb_build_object('state','idle'); end if;
 c:=tfk_stripe_sandbox.claim_event(i.event_id,i.event_created,i.customer_id,i.subscription_id);
 if c->>'state'<>'claimed' then return jsonb_build_object('state','idle'); end if;
 return c||jsonb_build_object('eventId',i.event_id,'eventCreated',i.event_created,'eventSubscriptionId',i.subscription_id);
end $$;

-- Fixed count-only telemetry. Callers can alert externally on dead>0,
-- blocked>0 or due backlog; no identifiers or unsolicited notifications.
create function tfk_stripe_sandbox.recovery_health() returns jsonb
language sql volatile security definer set search_path='' as $$
 select jsonb_build_object(
  'pending',count(*) filter(where j.state='pending'),
  'retry',count(*) filter(where j.state='retry'),
  'running',count(*) filter(where j.state='running'),
  'dead',count(*) filter(where j.state='dead'),
  'completed',count(*) filter(where j.state='completed'),
  'due',count(*) filter(where j.state in ('pending','retry','running') and
   (j.state='running' or j.next_attempt_at<=clock_timestamp()) and
   (b.lease_until is null or b.lease_until<=clock_timestamp()) and
   b.checkout_state<>'expired' and b.session_id is not null and
   (b.subscription_id is null or b.subscription_id=i.subscription_id) and tfk_stripe_sandbox.eligible_now(b.user_id)),
  'blocked',count(*) filter(where j.state in ('pending','retry','running') and
   (not tfk_stripe_sandbox.eligible_now(b.user_id) or b.checkout_state='expired' or b.session_id is null or
    (b.subscription_id is not null and b.subscription_id<>i.subscription_id))))
 from tfk_stripe_sandbox.recovery_jobs j join tfk_stripe_sandbox.event_identities i on i.event_id=j.event_id
 join tfk_stripe_sandbox.bindings b on b.binding_id=i.binding_id
$$;

-- Owner-only manual workflow, not an admin/browser/service RPC. Exact
-- binding/event, eligibility and a single extra attempt; no budget reset.
-- A replay cannot fabricate a receipt, skip canonical readback, or revive
-- a completed or deleted event. Audit and extra budget commit atomically.
create function tfk_stripe_sandbox.owner_replay_dead_event(p_event text,p_binding uuid,p_reason text)
returns boolean language plpgsql security invoker set search_path='' as $$
declare b tfk_stripe_sandbox.bindings; i tfk_stripe_sandbox.event_identities; j tfk_stripe_sandbox.recovery_jobs; u uuid;
begin
 if current_setting('transaction_isolation')<>'read committed' or p_reason is null or
  p_reason not in ('provider_recovered','operator_verified','temporary_failure_resolved') then return false; end if;
 select user_id into u from tfk_stripe_sandbox.bindings where binding_id=p_binding;
 if not found or not tfk_stripe_sandbox.lock_eligible(u) then return false; end if;
 select * into b from tfk_stripe_sandbox.bindings where binding_id=p_binding for update;
 if not found or b.checkout_state='expired' or b.session_id is null or b.lease_until>clock_timestamp() then return false; end if;
 select * into i from tfk_stripe_sandbox.event_identities where event_id=p_event and binding_id=p_binding for share;
 if not found or i.customer_id is distinct from b.customer_id or
  (b.subscription_id is not null and b.subscription_id<>i.subscription_id) then return false; end if;
 select * into j from tfk_stripe_sandbox.recovery_jobs where event_id=p_event for update;
 if not found or j.state<>'dead' or j.attempts<>5 or j.replay_count<>0 or
  exists(select 1 from tfk_stripe_sandbox.event_receipts where event_id=p_event) or
  not tfk_stripe_sandbox.eligible_now(u) then return false; end if;
 insert into tfk_stripe_sandbox.recovery_replay_audit(event_id,binding_id,database_operator,reason)
  values(p_event,p_binding,current_user,p_reason);
 update tfk_stripe_sandbox.recovery_jobs set state='retry',replay_count=1,
  next_attempt_at=clock_timestamp(),finished_at=null,updated_at=clock_timestamp() where event_id=p_event;
 return true;
exception when unique_violation then return false;
end $$;

-- Owner-only, explicit bounded housekeeping. Remove only completed job
-- diagnostics older than 30 days, never identities, receipts, audit or dead
-- letters. FK cascade still honors account deletion.
create function tfk_stripe_sandbox.owner_prune_completed_jobs() returns integer
language plpgsql security invoker set search_path='' as $$
declare n int;
begin
 with candidates as (
  select j.event_id from tfk_stripe_sandbox.recovery_jobs j
  where j.state='completed' and j.finished_at<clock_timestamp()-interval '30 days'
   and exists(select 1 from tfk_stripe_sandbox.event_receipts r where r.event_id=j.event_id)
  order by j.finished_at,j.event_id limit 100 for update of j skip locked
 )
 delete from tfk_stripe_sandbox.recovery_jobs j using candidates c where j.event_id=c.event_id;
 get diagnostics n=row_count;
 return n;
end $$;

revoke all on function tfk_stripe_sandbox.fail_event(uuid,uuid,uuid,text,text),
 tfk_stripe_sandbox.claim_due_event(),tfk_stripe_sandbox.recovery_health(),
 tfk_stripe_sandbox.owner_replay_dead_event(text,uuid,text),tfk_stripe_sandbox.owner_prune_completed_jobs()
 from public,anon,authenticated,service_role;
grant execute on function tfk_stripe_sandbox.fail_event(uuid,uuid,uuid,text,text),
 tfk_stripe_sandbox.claim_due_event(),tfk_stripe_sandbox.recovery_health() to service_role;

-- Fixed service-only, SECURITY INVOKER API bridges, no route registration.
create function public.tfk_sandbox_fail_event(p_binding uuid,p_reservation uuid,p_fence uuid,p_event text,p_failure text)
returns boolean language sql security invoker set search_path='' as $$
 select case when current_user='service_role' then tfk_stripe_sandbox.fail_event(p_binding,p_reservation,p_fence,p_event,p_failure) else false end
$$;
create function public.tfk_sandbox_claim_due_event() returns jsonb language sql security invoker set search_path='' as $$
 select case when current_user='service_role' then tfk_stripe_sandbox.claim_due_event() else '{"state":"denied"}'::jsonb end
$$;
create function public.tfk_sandbox_recovery_health() returns jsonb language sql security invoker set search_path='' as $$
 select case when current_user='service_role' then tfk_stripe_sandbox.recovery_health() else '{}'::jsonb end
$$;
revoke all on function public.tfk_sandbox_fail_event(uuid,uuid,uuid,text,text),
 public.tfk_sandbox_claim_due_event(),public.tfk_sandbox_recovery_health() from public,anon,authenticated,service_role;
grant execute on function public.tfk_sandbox_fail_event(uuid,uuid,uuid,text,text),
 public.tfk_sandbox_claim_due_event(),public.tfk_sandbox_recovery_health() to service_role;
