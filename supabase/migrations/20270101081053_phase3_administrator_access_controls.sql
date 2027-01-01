
-- Phase 3: no inherited administrator access; no implicit sensitive consent.
alter table public.coaching_privacy_settings
 alter column share_progress set default false,
 alter column share_nutrition set default false,
 alter column share_accountability set default false,
 add column confirmed_relationship_id uuid references public.coach_client_relationships(id) on delete set null,
 add column confirmed_at timestamptz;
drop policy coaching_privacy_insert_own on public.coaching_privacy_settings;
drop policy coaching_privacy_update_own on public.coaching_privacy_settings;
revoke insert, update on public.coaching_privacy_settings from authenticated;

create function private.account_is_live(p_user uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from auth.users where id=p_user)
 and not exists(select 1 from private.account_deletions where user_id=p_user);
$$;
revoke all on function private.account_is_live(uuid) from public,anon,authenticated;

create or replace function private.can_coach_client(target_client_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select private.account_is_live(auth.uid()) and private.account_is_live(target_client_id)
 and private.current_user_has_coach_access() and exists(
 select 1 from public.coach_client_relationships r
 where r.coach_user_id=auth.uid() and r.client_user_id=target_client_id and r.status='active');
$$;
create function private.can_read_coach_relationship(p_relationship uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.coach_client_relationships r where r.id=p_relationship
 and r.coach_user_id=auth.uid() and r.status='active' and private.can_coach_client(r.client_user_id));
$$;
revoke all on function private.can_read_coach_relationship(uuid) from public,anon,authenticated;
grant execute on function private.can_read_coach_relationship(uuid) to authenticated;

drop policy coach_relationships_select_participant on public.coach_client_relationships;
create policy coach_relationships_select_participant on public.coach_client_relationships for select to authenticated
 using (client_user_id=(select auth.uid()) or private.can_read_coach_relationship(id));
drop policy coach_goals_select_bounded on public.coach_goals;
create policy coach_goals_select_bounded on public.coach_goals for select to authenticated
 using ((client_user_id=(select auth.uid()) and client_visible) or private.can_read_coach_relationship(relationship_id));
drop policy coach_notes_select_bounded on public.coach_notes;
create policy coach_notes_select_bounded on public.coach_notes for select to authenticated
 using ((client_user_id=(select auth.uid()) and client_visible) or private.can_read_coach_relationship(relationship_id));

-- Confirmation is bound to precisely one active relationship, not inherited by assignment.
create function public.save_coaching_privacy(p_relationship_id uuid,p_share_progress boolean,p_share_nutrition boolean,
 p_share_accountability boolean,p_share_glp1_summary boolean) returns void
language plpgsql security definer set search_path='' as $$
begin
 if not private.account_is_live(auth.uid()) or not exists(
   select 1 from public.coach_client_relationships r where r.id=p_relationship_id
   and r.client_user_id=auth.uid() and r.status='active' and private.account_is_live(r.coach_user_id)
   for update) then raise exception 'Active member relationship required' using errcode='42501'; end if;
 insert into public.coaching_privacy_settings(user_id,share_progress,share_nutrition,share_accountability,
 share_glp1_summary,share_glp1_details,confirmed_relationship_id,confirmed_at)
 values(auth.uid(),p_share_progress,p_share_nutrition,p_share_accountability,p_share_glp1_summary,false,p_relationship_id,now())
 on conflict(user_id) do update set share_progress=excluded.share_progress,share_nutrition=excluded.share_nutrition,
 share_accountability=excluded.share_accountability,share_glp1_summary=excluded.share_glp1_summary,
 share_glp1_details=false,confirmed_relationship_id=excluded.confirmed_relationship_id,confirmed_at=excluded.confirmed_at;
end; $$;
revoke all on function public.save_coaching_privacy(uuid,boolean,boolean,boolean,boolean) from public,anon,authenticated;
grant execute on function public.save_coaching_privacy(uuid,boolean,boolean,boolean,boolean) to authenticated;

-- Pausing/ending a relationship invalidates confirmation even if subsequently resumed.
create function private.invalidate_coaching_confirmation() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if old.status='active' and new.status<>'active' then
  update public.coaching_privacy_settings set confirmed_relationship_id=null,confirmed_at=null
   where confirmed_relationship_id=old.id;
 end if;
 return new;
end; $$;
revoke all on function private.invalidate_coaching_confirmation() from public,anon,authenticated;
create trigger invalidate_coaching_confirmation after update of status on public.coach_client_relationships
 for each row execute function private.invalidate_coaching_confirmation();

create function private.confirmed_coaching_privacy(p_client uuid)
returns public.coaching_privacy_settings language sql stable security definer set search_path='' as $$
 select s.* from public.coaching_privacy_settings s where s.user_id=p_client
 and s.confirmed_at is not null and private.can_read_coach_relationship(s.confirmed_relationship_id);
$$;
revoke all on function private.confirmed_coaching_privacy(uuid) from public,anon,authenticated;

create or replace function public.get_coach_client_summary(client_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare result jsonb; privacy public.coaching_privacy_settings; local_today date; score_input jsonb; client_timezone text;
begin
  if auth.uid() is null or not private.can_coach_client(client_id) then raise exception 'Active coaching relationship required' using errcode='42501'; end if;
  select * into privacy from private.confirmed_coaching_privacy(client_id);
  select (now() at time zone p.timezone)::date,p.timezone into local_today,client_timezone from public.profiles p where p.id=client_id;
  score_input := private.accountability_score_input(client_id);
  select jsonb_build_object(
    'today',local_today,
    'availability',jsonb_build_object('progress',coalesce(privacy.share_progress,false),'nutrition',coalesce(privacy.share_nutrition,false),'accountability',coalesce(privacy.share_accountability,false)),
    'score_input',case when privacy.share_progress and privacy.share_nutrition and privacy.share_accountability then score_input end,
    'client_id', p.id, 'display_name', coalesce(p.display_name,p.first_name,'Client'), 'unit_system', p.unit_system, 'timezone', p.timezone,
    'goal', case when privacy.share_progress then (select jsonb_build_object('goal_type',g.goal_type,'starting_weight',g.starting_weight,'goal_weight',g.goal_weight) from public.user_goals g where g.user_id=client_id and g.is_active limit 1) end,
    'progress', case when privacy.share_progress then jsonb_build_object(
      'latest_weight',(select w.weight_kg from public.weight_entries w where w.user_id=client_id and w.recorded_at<=now() order by w.recorded_at desc limit 1),
      'last_weigh_in',(select w.recorded_at from public.weight_entries w where w.user_id=client_id and w.recorded_at<=now() order by w.recorded_at desc limit 1),
      'change_7d',(select round((newest.weight_kg-oldest.weight_kg)::numeric,2) from (select weight_kg from public.weight_entries where user_id=client_id and recorded_at >= (local_today-6)::timestamp at time zone client_timezone and recorded_at <= now() order by recorded_at desc limit 1) newest cross join (select weight_kg from public.weight_entries where user_id=client_id and recorded_at >= (local_today-6)::timestamp at time zone client_timezone and recorded_at <= now() order by recorded_at limit 1) oldest),
      'change_30d',(select round((newest.weight_kg-oldest.weight_kg)::numeric,2) from (select weight_kg from public.weight_entries where user_id=client_id and recorded_at >= (local_today-29)::timestamp at time zone client_timezone and recorded_at <= now() order by recorded_at desc limit 1) newest cross join (select weight_kg from public.weight_entries where user_id=client_id and recorded_at >= (local_today-29)::timestamp at time zone client_timezone and recorded_at <= now() order by recorded_at limit 1) oldest)
    ) end,
    'nutrition', case when privacy.share_nutrition then (
      select jsonb_build_object(
        'logged_days_7d',count(*) filter(where (d->>'logged')::boolean),
        'protein_days_7d',count(*) filter(where (d->>'proteinTarget')::numeric>0 and (d->>'protein')::numeric >= (d->>'proteinTarget')::numeric*.85),
        'water_days_7d',count(*) filter(where (d->>'waterTarget')::numeric>0 and (d->>'water')::numeric >= (d->>'waterTarget')::numeric*.85)
      ) from jsonb_array_elements(score_input->'days') d
    ) end,
    'accountability', case when privacy.share_accountability then (
      select jsonb_build_object(
        'habit_completion_pct',coalesce(round(100.0*sum((d->>'habitCompleted')::numeric)/nullif(sum((d->>'habitAvailable')::numeric),0),2),0),
        'habit_opportunities',coalesce(sum((d->>'habitAvailable')::integer),0),
        'check_in_days_7d',count(*) filter(where (d->>'checkedIn')::boolean),
        'last_check_in',(select max(ci.check_in_date) from public.daily_check_ins ci where ci.user_id=client_id and ci.check_in_date<=local_today)
      ) from jsonb_array_elements(score_input->'days') d
    ) end,
    'glp1_summary', case when privacy.share_glp1_summary then jsonb_build_object(
      'active_medication',(select m.medication_name from public.glp1_medication_profiles m where m.user_id=client_id and m.is_active order by m.updated_at desc limit 1),
      'last_journal_entry',(select greatest((select max(d.taken_at) from public.glp1_dose_logs d where d.user_id=client_id),(select max(s.logged_at) from public.glp1_symptom_logs s where s.user_id=client_id))),
      'recent_symptom_log_exists',exists(select 1 from public.glp1_symptom_logs s where s.user_id=client_id and s.logged_at>=now()-interval '7 days')
    ) end
  ) into result from public.profiles p where p.id=client_id;
  return result;
end; $$;
create or replace function public.get_coach_dashboard()
returns setof jsonb language plpgsql stable security definer set search_path = '' as $$
declare relation record;
begin
  if auth.uid() is null or not (private.current_user_has_coach_access() and private.account_is_live(auth.uid())) then raise exception 'Coach access required' using errcode='42501'; end if;
  for relation in select r.client_user_id from public.coach_client_relationships r where r.status='active' and r.coach_user_id=auth.uid() and private.can_coach_client(r.client_user_id) order by r.created_at loop
    return next public.get_coach_client_summary(relation.client_user_id);
  end loop;
end; $$;
create or replace function public.update_coach_goal(p_goal_id uuid, p_title text, p_description text, p_category public.coach_goal_category, p_target_date date, p_priority public.coach_goal_priority, p_client_visible boolean)
returns public.coach_goals language plpgsql security definer set search_path = '' as $$
declare saved public.coach_goals;
begin
  update public.coach_goals g set title=trim(p_title),description=nullif(trim(p_description),''),category=p_category,target_date=p_target_date,priority=p_priority,client_visible=p_client_visible
  where g.id=p_goal_id and g.coach_user_id=auth.uid() and g.status='active' and private.can_read_coach_relationship(g.relationship_id) returning * into saved;
  if saved.id is null then raise exception 'Active goal not found' using errcode='P0002'; end if;
  return saved;
end; $$;
create or replace function public.set_coach_goal_status(p_goal_id uuid, p_status public.coach_goal_status)
returns public.coach_goals language plpgsql security definer set search_path = '' as $$
declare saved public.coach_goals;
begin
  if p_status not in ('completed','archived') then raise exception 'Invalid status transition' using errcode='22023'; end if;
  update public.coach_goals g set status=p_status, completed_at=case when p_status='completed' then now() else null end
  where g.id=p_goal_id and g.coach_user_id=auth.uid() and private.can_read_coach_relationship(g.relationship_id) returning * into saved;
  if saved.id is null then raise exception 'Goal not found' using errcode='P0002'; end if;
  return saved;
end; $$;
create or replace function private.training_relationship(client_id uuid) returns uuid language sql stable security definer set search_path='' as $$
 select r.id from public.coach_client_relationships r
 where private.can_coach_client(client_id) and r.coach_user_id=auth.uid() and r.client_user_id=client_id and r.status='active' limit 1;
$$;
create or replace function private.report_context(p_client_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare uid uuid:=auth.uid(); target uuid; features text[]; p public.profiles;
 privacy public.coaching_privacy_settings; rid uuid; coach boolean:=p_client_id is not null;
begin
 if not private.account_is_live(uid) or not public.has_current_feature('advanced_reports') then
  raise exception 'Report access required' using errcode='42501';
 end if;
 select feature_codes into features from public.get_current_entitlements();
 target:=coalesce(p_client_id,uid);
 if coach then
  -- Reports intentionally have no administrator relationship override.
  if not private.can_coach_client(target) then
   raise exception 'Active coaching relationship required' using errcode='42501';
  end if;
  select id into rid from public.coach_client_relationships
   where coach_user_id=uid and client_user_id=target and status='active';
  if rid is null then raise exception 'Active coaching relationship required' using errcode='42501'; end if;
  select * into privacy from private.confirmed_coaching_privacy(target);
 end if;
 select * into strict p from public.profiles where id=target;
 return jsonb_build_object('timezone',p.timezone,'unit_system',p.unit_system,
  'today',(now() at time zone p.timezone)::date,'coach_view',coach,
  'progress',case when coach then coalesce(privacy.share_progress,false) else 'progress_tracking'=any(features) end,
  'nutrition',case when coach then coalesce(privacy.share_nutrition,false) else 'nutrition_tracking'=any(features) end,
  'hydration',case when coach then coalesce(privacy.share_nutrition,false) else 'water_tracking'=any(features) end,
  'accountability',case when coach then coalesce(privacy.share_accountability,false) else 'habits'=any(features) and 'daily_check_ins'=any(features) and 'weekly_check_ins'=any(features) end,
  'score', 'tfk_score'=any(features), 'training','workouts'=any(features));
end; $$;

-- The database owner is the only grant issuer. No authenticated or service API issuance.
create table private.admin_case_grants (
 id uuid primary key default gen_random_uuid(),
 operator_id uuid not null references auth.users(id) on delete cascade,
 target_id uuid not null references auth.users(id) on delete cascade,
 approved_by uuid not null references auth.users(id) on delete cascade,
 action text not null check(action in ('support_lookup','grant_coach_role','assign_coach','grant_internal_plan')),
 coach_id uuid references auth.users(id) on delete cascade,
 plan_code text,
 membership_end timestamptz,
 created_at timestamptz not null default now(),
 expires_at timestamptz not null,
 revoked_at timestamptz,
 uses integer not null default 0 check(uses between 0 and 10),
 check(operator_id<>approved_by and operator_id<>target_id),
 check(expires_at>created_at and expires_at<=created_at+interval '24 hours'),
 check((action='assign_coach')=(coach_id is not null)),
 check((action='grant_internal_plan')=(plan_code is not null and membership_end is not null)),
 check(membership_end is null or (membership_end>created_at and membership_end<=created_at+interval '30 days'))
);
create table private.admin_case_audit (
 id uuid primary key default gen_random_uuid(), case_id uuid not null,
 operator_id uuid not null, target_id uuid not null, action text not null,
 occurred_at timestamptz not null default clock_timestamp()
);
create table private.admin_operations_config (
 singleton boolean primary key default true check(singleton),
 internal_grants_enabled boolean not null default false
);
insert into private.admin_operations_config default values;
alter table private.admin_case_grants enable row level security;
alter table private.admin_case_audit enable row level security;
alter table private.admin_operations_config enable row level security;
revoke all on private.admin_case_grants,private.admin_case_audit,private.admin_operations_config from public,anon,authenticated,service_role;

create function private.claim_admin_case(p_target uuid,p_action text,p_coach uuid default null,p_plan text default null,p_case uuid default null)
returns private.admin_case_grants language plpgsql security definer set search_path='' as $$
declare g private.admin_case_grants;
begin
 if not private.current_user_is_admin() or not private.account_is_live(auth.uid()) or not private.account_is_live(p_target)
 then raise exception 'Authorized case required' using errcode='42501'; end if;
 select * into g from private.admin_case_grants c
 where c.operator_id=auth.uid() and c.target_id=p_target and c.action=p_action
 and c.coach_id is not distinct from p_coach and c.plan_code is not distinct from p_plan
 and (p_case is null or c.id=p_case) and c.revoked_at is null and c.expires_at>clock_timestamp()
 and c.uses<case when p_action='support_lookup' then 10 else 1 end
 order by c.created_at,c.id limit 1 for update;
 if g.id is null then raise exception 'Authorized case required' using errcode='42501'; end if;
 update private.admin_case_grants set uses=uses+1 where id=g.id;
 insert into private.admin_case_audit(case_id,operator_id,target_id,action) values(g.id,g.operator_id,g.target_id,g.action);
 return g;
end; $$;
revoke all on function private.claim_admin_case(uuid,text,uuid,text,uuid) from public,anon,authenticated,service_role;

create function public.admin_support_lookup(p_target_user_id uuid,p_case_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 if p_case_id is null then raise exception 'Authorized case required' using errcode='42501'; end if;
 perform private.claim_admin_case(p_target_user_id,'support_lookup',null,null,p_case_id);
 select jsonb_build_object('member_id',p_target_user_id,'plan_code',p.code,'subscription_status',s.status)
 into result from public.user_subscriptions s join public.plans p on p.id=s.plan_id
 where s.user_id=p_target_user_id order by s.created_at desc limit 1;
 return coalesce(result,jsonb_build_object('member_id',p_target_user_id,'plan_code',null,'subscription_status',null));
end; $$;
revoke all on function public.admin_support_lookup(uuid,uuid) from public,anon,authenticated;
grant execute on function public.admin_support_lookup(uuid,uuid) to authenticated;

create or replace function public.admin_grant_coach_role(target_user_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.claim_admin_case(target_user_id,'grant_coach_role');
  if target_user_id = auth.uid() then raise exception 'Use a dedicated coach account' using errcode='22023'; end if;
  update public.user_roles set role = 'coach' where user_id = target_user_id and role = 'user';
  if not found then raise exception 'Target must currently have user role' using errcode='22023'; end if;
end; $$;
create or replace function public.admin_assign_coach_client(target_coach_user_id uuid, target_client_user_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare saved_id uuid;
begin
  perform private.claim_admin_case(target_client_user_id,'assign_coach',target_coach_user_id);
  if not private.account_is_live(target_coach_user_id) then raise exception 'Coach unavailable' using errcode='42501'; end if;
  if not exists (select 1 from public.user_roles where user_id=target_coach_user_id and role='coach') then raise exception 'Coach role required' using errcode='22023'; end if;
  if not exists (select 1 from public.user_roles where user_id=target_client_user_id and role='user') then raise exception 'Client user role required' using errcode='22023'; end if;
  insert into public.coach_client_relationships (coach_user_id, client_user_id, status, started_at)
  values (target_coach_user_id, target_client_user_id, 'active', now()) returning id into saved_id;
  insert into public.coaching_privacy_settings (user_id) values (target_client_user_id) on conflict (user_id) do nothing;
  return saved_id;
end; $$;

drop policy if exists user_subscriptions_select_owner_or_admin on public.user_subscriptions;
drop policy if exists user_subscriptions_insert_admin on public.user_subscriptions;
drop policy if exists user_subscriptions_update_admin on public.user_subscriptions;
revoke insert (user_id,plan_id,status,provider), update (status,current_period_end) on public.user_subscriptions from authenticated;
-- The prior combined policy is replaced below (exact name checked against previous migration).
create policy phase3_subscription_owner_read on public.user_subscriptions for select to authenticated using(user_id=(select auth.uid()));
create or replace function public.admin_assign_internal_plan(target_user_id uuid,target_plan_code text)
returns uuid language plpgsql security definer set search_path='' as $$
declare g private.admin_case_grants; selected_plan_id uuid; created_subscription_id uuid;
begin
 if not coalesce((select internal_grants_enabled from private.admin_operations_config where singleton),false) then
 raise exception 'Internal grants disabled' using errcode='42501'; end if;
 g:=private.claim_admin_case(target_user_id,'grant_internal_plan',null,target_plan_code);
 if g.membership_end<=clock_timestamp() then raise exception 'Membership grant expired' using errcode='42501'; end if;
 select id into selected_plan_id from public.plans where code=target_plan_code and is_active;
 if selected_plan_id is null then raise exception 'Active plan not found' using errcode='22023'; end if;
 perform pg_advisory_xact_lock(hashtextextended(target_user_id::text,0));
 perform 1 from public.user_subscriptions where user_id=target_user_id and status in ('active','trialing','past_due','incomplete') for update;
 if exists(select 1 from public.user_subscriptions where user_id=target_user_id
 and status in ('active','trialing','past_due','incomplete') and provider is distinct from 'internal') then
 raise exception 'Externally managed subscription' using errcode='42501'; end if;
 update public.user_subscriptions set status='expired',current_period_end=coalesce(current_period_end,now())
 where user_id=target_user_id and status in ('active','trialing','past_due','incomplete') and provider='internal';
 insert into public.user_subscriptions(user_id,plan_id,status,provider,current_period_end)
 values(target_user_id,selected_plan_id,'active','internal',g.membership_end) returning id into created_subscription_id;
 return created_subscription_id;
end; $$;
revoke all on function public.admin_assign_internal_plan(uuid,text) from public,anon,authenticated;
grant execute on function public.admin_assign_internal_plan(uuid,text) to authenticated;
