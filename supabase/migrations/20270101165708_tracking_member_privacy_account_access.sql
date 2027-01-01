-- Local-only draft. Narrow account services; do not unlock legacy tables,
-- optional adapters, payment mutation or administrator paths.
create table private.member_review_requests (
 user_id uuid not null references auth.users(id) on delete cascade,
 kind text not null check(kind in ('full_data_access','eligibility_review','privacy_support','billing_support','cancellation_review')),
 state text not null check(state in ('queued_local','withdrawn')),
 revision bigint not null check(revision>0),
 requested_at timestamptz not null default clock_timestamp(),
 updated_at timestamptz not null default clock_timestamp(),
 primary key(user_id,kind)
);
alter table private.member_review_requests enable row level security;
revoke all on private.member_review_requests from public,anon,authenticated,service_role;

-- Account services are accessible to a live account even if tracking is
-- restricted, policy absent, consent withdrawn or no paid entitlement exists.
-- tracking_actor derives the identity and checks it after the account lock.
create function private.member_review_status() returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=private.tracking_actor(); result jsonb;
begin
 select coalesce(jsonb_agg(jsonb_build_object('kind',r.kind,'state',r.state,'revision',r.revision,'requestedAt',r.requested_at,'updatedAt',r.updated_at) order by r.kind),'[]'::jsonb)
 into result from private.member_review_requests r where r.user_id=actor;
 return result;
end $$;
revoke all on function private.member_review_status() from public,anon,authenticated,service_role;

create function private.member_review_choice(p_kind text,p_submit boolean,p_expected_revision bigint,p_confirm boolean)
returns boolean language plpgsql security definer set search_path='' as $$
declare actor uuid:=private.tracking_actor(); r private.member_review_requests; next_state text;
begin
 if p_kind is null or p_kind not in ('full_data_access','eligibility_review','privacy_support','billing_support','cancellation_review')
   or p_submit is null or p_confirm is not true then raise exception 'Explicit review request choice required' using errcode='42501'; end if;
 next_state:=case when p_submit then 'queued_local' else 'withdrawn' end;
 select * into r from private.member_review_requests where user_id=actor and kind=p_kind;
 if r.user_id is null then
  if not p_submit or p_expected_revision is not null then raise exception 'Request changed; reload' using errcode='42501'; end if;
  insert into private.member_review_requests(user_id,kind,state,revision) values(actor,p_kind,next_state,1);
  return true;
 end if;
 -- Same-state retries cannot create duplicates or mutate timestamps.
 if r.state=next_state then return true; end if;
 if p_expected_revision is distinct from r.revision then raise exception 'Request changed; reload' using errcode='42501'; end if;
 update private.member_review_requests set state=next_state,revision=revision+1,
  requested_at=case when p_submit then clock_timestamp() else requested_at end,updated_at=clock_timestamp()
 where user_id=actor and kind=p_kind;
 return true;
end $$;
revoke all on function private.member_review_choice(text,boolean,bigint,boolean) from public,anon,authenticated,service_role;

-- Deliberately only the locally recorded current (or latest historical)
-- subscription summary. No payment, customer, subscription, invoice or card IDs,
-- provider calls, entitlement inference or state mutation.
create function private.member_billing_summary() returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=private.tracking_actor(); result jsonb;
begin
 select jsonb_build_object('kind',case when s.status in ('active','trialing','past_due','incomplete') then 'current' else 'historical' end,
  'plan',p.name,'status',s.status::text,'periodEnd',s.current_period_end,'cancelAtPeriodEnd',s.cancel_at_period_end,'recordUpdatedAt',s.updated_at)
 into result from public.user_subscriptions s join public.plans p on p.id=s.plan_id where s.user_id=actor
 order by (s.status in ('active','trialing','past_due','incomplete')) desc,s.updated_at desc,s.id desc limit 1;
 return coalesce(result,jsonb_build_object('kind','none'));
end $$;
revoke all on function private.member_billing_summary() from public,anon,authenticated,service_role;

-- Self-service, bounded snapshot of *new tracking foundation* data only.
-- Never query legacy health, billing, profile, coach or media tables. The
-- explicit projections prevent future columns from silently leaking.
-- No stored export file, link, provider operation, raw DOB or credential.
create function private.member_tracking_export() returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=private.tracking_actor(); total bigint; result jsonb;
begin
 select (select count(*) from private.tracking_member_state where user_id=actor)
  +(select count(*) from private.tracking_receipts where user_id=actor)
  +(select count(*) from private.tracking_check_ins where user_id=actor)
  +(select count(*) from private.optional_feature_choices where user_id=actor)
  +(select count(*) from private.optional_feature_receipts where user_id=actor)
  +(select count(*) from private.member_review_requests where user_id=actor) into total;
 if total>5000 then raise exception 'Export exceeds local scope; request full access review' using errcode='54000'; end if;
 select jsonb_build_object(
  'schemaVersion',1,'scope','tracking_foundation_only','generatedAt',clock_timestamp(),'memberId',actor,
  'eligibilityAndConsent',(select jsonb_build_object('ageStatus',s.age_status,'agePolicy',s.age_policy,'ageCheckedAt',s.age_checked_at,'policyId',s.policy_id,
    'termsDigest',s.terms_digest,'privacyDigest',s.privacy_digest,'processingDigest',s.processing_digest,'setupComplete',s.setup_complete,'revision',s.revision)
    from private.tracking_member_state s where s.user_id=actor),
  'trackingReceipts',(select coalesce(jsonb_agg(jsonb_build_object('revision',r.revision,'policyId',r.policy_id,'kind',r.kind,'digest',r.content_digest,'recordedAt',r.recorded_at) order by r.revision,r.kind),'[]'::jsonb) from private.tracking_receipts r where r.user_id=actor),
  'checkIns',(select coalesce(jsonb_agg(jsonb_build_object('date',c.recorded_date,'recordedAt',c.recorded_at) order by c.recorded_date),'[]'::jsonb) from private.tracking_check_ins c where c.user_id=actor),
  'optionalChoices',(select coalesce(jsonb_agg(jsonb_build_object('feature',c.feature,'documentId',c.document_id,'generation',c.generation,'digest',c.digest,'baseRevision',c.base_revision,'granted',c.granted,'revision',c.revision) order by c.feature),'[]'::jsonb) from private.optional_feature_choices c where c.user_id=actor),
  'optionalReceipts',(select coalesce(jsonb_agg(jsonb_build_object('feature',r.feature,'revision',r.revision,'documentId',r.document_id,'generation',r.generation,'digest',r.digest,'granted',r.granted,'recordedAt',r.recorded_at) order by r.feature,r.revision),'[]'::jsonb) from private.optional_feature_receipts r where r.user_id=actor),
  'reviewRequests',private.member_review_status()) into result;
 return result;
end $$;
revoke all on function private.member_tracking_export() from public,anon,authenticated,service_role;

grant execute on function private.member_review_status(),private.member_review_choice(text,boolean,bigint,boolean),private.member_billing_summary(),private.member_tracking_export() to authenticated;
create function public.tfk_member_review_status() returns jsonb language sql security invoker set search_path='' as $$select private.member_review_status()$$;
create function public.tfk_member_review_choice(p_kind text,p_submit boolean,p_expected_revision bigint,p_confirm boolean) returns boolean language sql security invoker set search_path='' as $$select private.member_review_choice(p_kind,p_submit,p_expected_revision,p_confirm)$$;
create function public.tfk_member_billing_summary() returns jsonb language sql security invoker set search_path='' as $$select private.member_billing_summary()$$;
create function public.tfk_member_tracking_export() returns jsonb language sql security invoker set search_path='' as $$select private.member_tracking_export()$$;
revoke all on function public.tfk_member_review_status(),public.tfk_member_review_choice(text,boolean,bigint,boolean),public.tfk_member_billing_summary(),public.tfk_member_tracking_export() from public,anon,authenticated,service_role;
grant execute on function public.tfk_member_review_status(),public.tfk_member_review_choice(text,boolean,bigint,boolean),public.tfk_member_billing_summary(),public.tfk_member_tracking_export() to authenticated;
