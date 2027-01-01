-- Owner-authorized staging preparation. The existing private schema stays
-- unexposed. Only the trusted service role may invoke these fixed RPCs.
-- SECURITY INVOKER preserves the private store's grants and authorization.
-- No browser-role grants, allowlist, provider calls, entitlement writes or routes.
create function public.tfk_sandbox_claim_checkout(p_user_id uuid) returns jsonb
language sql security invoker set search_path='' as $$
  select case when current_user='service_role'
    then tfk_stripe_sandbox.claim_checkout(p_user_id) else '{"state":"denied"}'::jsonb end
$$;
create function public.tfk_sandbox_attach_customer(p_binding uuid,p_reservation uuid,p_fence uuid,p_customer text)
returns boolean language sql security invoker set search_path='' as $$
  select case when current_user='service_role'
    then tfk_stripe_sandbox.attach_customer(p_binding,p_reservation,p_fence,p_customer) else false end
$$;
create function public.tfk_sandbox_attach_session(p_binding uuid,p_reservation uuid,p_fence uuid,p_session text)
returns boolean language sql security invoker set search_path='' as $$
  select case when current_user='service_role'
    then tfk_stripe_sandbox.attach_session(p_binding,p_reservation,p_fence,p_session) else false end
$$;
create function public.tfk_sandbox_record_checkout(p_binding uuid,p_reservation uuid,p_fence uuid,p_session text,
  p_state text,p_expires_at timestamptz,p_subscription text)
returns boolean language sql security invoker set search_path='' as $$
  select case when current_user='service_role'
    then tfk_stripe_sandbox.record_checkout(p_binding,p_reservation,p_fence,p_session,p_state,p_expires_at,p_subscription) else false end
$$;
create function public.tfk_sandbox_claim_event(p_event text,p_created bigint,p_customer text,p_subscription text)
returns jsonb language sql security invoker set search_path='' as $$
  select case when current_user='service_role'
    then tfk_stripe_sandbox.claim_event(p_event,p_created,p_customer,p_subscription) else '{"state":"denied"}'::jsonb end
$$;
create function public.tfk_sandbox_record_subscription(p_binding uuid,p_reservation uuid,p_fence uuid,
  p_event text,p_created bigint,p_customer text,p_session text,p_subscription text,p_status text,
  p_period_start timestamptz,p_period_end timestamptz,p_trial_end timestamptz,p_cancel_at_period_end boolean)
returns boolean language sql security invoker set search_path='' as $$
  select case when current_user='service_role'
    then tfk_stripe_sandbox.record_subscription(p_binding,p_reservation,p_fence,p_event,p_created,p_customer,p_session,p_subscription,
      p_status,p_period_start,p_period_end,p_trial_end,p_cancel_at_period_end) else false end
$$;

revoke all on function public.tfk_sandbox_claim_checkout(uuid) from public, anon, authenticated, service_role;
revoke all on function public.tfk_sandbox_attach_customer(uuid,uuid,uuid,text) from public, anon, authenticated, service_role;
revoke all on function public.tfk_sandbox_attach_session(uuid,uuid,uuid,text) from public, anon, authenticated, service_role;
revoke all on function public.tfk_sandbox_record_checkout(uuid,uuid,uuid,text,text,timestamptz,text) from public, anon, authenticated, service_role;
revoke all on function public.tfk_sandbox_claim_event(text,bigint,text,text) from public, anon, authenticated, service_role;
revoke all on function public.tfk_sandbox_record_subscription(uuid,uuid,uuid,text,bigint,text,text,text,text,timestamptz,timestamptz,timestamptz,boolean) from public, anon, authenticated, service_role;

grant execute on function public.tfk_sandbox_claim_checkout(uuid) to service_role;
grant execute on function public.tfk_sandbox_attach_customer(uuid,uuid,uuid,text) to service_role;
grant execute on function public.tfk_sandbox_attach_session(uuid,uuid,uuid,text) to service_role;
grant execute on function public.tfk_sandbox_record_checkout(uuid,uuid,uuid,text,text,timestamptz,text) to service_role;
grant execute on function public.tfk_sandbox_claim_event(text,bigint,text,text) to service_role;
grant execute on function public.tfk_sandbox_record_subscription(uuid,uuid,uuid,text,bigint,text,text,text,text,timestamptz,timestamptz,timestamptz,boolean) to service_role;
