-- Owner-authorized Phase 2A. Fail closed on existing inconsistent references.
-- Do not delete, rewrite or expose historical health/nutrition records.
-- The migration runner must execute this migration atomically.
set local lock_timeout = '5s';

-- Hold write-conflicting locks before preflight so validation and policy changes
-- see the same invariant; ordinary SELECTs remain available until DDL upgrades.
lock table public.foods, public.food_logs, public.saved_meals, public.saved_meal_items,
  public.glp1_medication_profiles, public.glp1_dose_logs, public.glp1_symptom_logs
  in share row exclusive mode;

do $$
begin
  if exists (
    select 1 from public.glp1_symptom_logs s
    join public.glp1_dose_logs d on d.id = s.dose_log_id and d.user_id = s.user_id
    where s.medication_profile_id is distinct from d.medication_profile_id
  ) then
    raise exception 'Phase 2A preflight: inconsistent medication links require owner review' using errcode = '23514';
  end if;
  if exists (
    select 1 from public.food_logs l join public.foods f on f.id = l.food_id
    where f.owner_user_id is not null and f.owner_user_id <> l.user_id
  ) or exists (
    select 1 from public.saved_meal_items i
    join public.saved_meals m on m.id = i.saved_meal_id
    join public.foods f on f.id = i.food_id
    where f.owner_user_id is not null and f.owner_user_id <> m.user_id
  ) then
    raise exception 'Phase 2A preflight: inconsistent food links require owner review' using errcode = '23514';
  end if;
end;
$$;

-- Explicitly qualify the OUTER symptom columns. The original nested predicate
-- accidentally resolved both medication_profile_id references to the dose row.
alter policy glp1_symptoms_owner_all on public.glp1_symptom_logs
  with check (
    (select auth.uid()) = glp1_symptom_logs.user_id
    and (select public.has_current_feature('glp1_journal'))
    and (glp1_symptom_logs.medication_profile_id is null or exists (
      select 1 from public.glp1_medication_profiles p
      where p.id = glp1_symptom_logs.medication_profile_id and p.user_id = (select auth.uid())
    ))
    and (glp1_symptom_logs.dose_log_id is null or exists (
      select 1 from public.glp1_dose_logs d
      where d.id = glp1_symptom_logs.dose_log_id
        and d.user_id = (select auth.uid())
        and d.medication_profile_id = glp1_symptom_logs.medication_profile_id
    ))
  );

-- Enforce the association even for privileged writers and later edits to dose
-- profiles. Preserve the existing FK name and its dose-only SET NULL on delete.
-- An already-linked dose cannot be reparented until its symptom link is resolved.
alter table public.glp1_dose_logs
  add constraint glp1_dose_logs_id_user_profile_key unique (id, user_id, medication_profile_id);
alter table public.glp1_symptom_logs
  drop constraint glp1_symptom_logs_dose_log_id_user_id_fkey,
  add constraint glp1_symptom_logs_dose_log_id_user_id_fkey
    foreign key (dose_log_id, user_id, medication_profile_id)
    references public.glp1_dose_logs (id, user_id, medication_profile_id)
    on delete set null (dose_log_id);

-- Keep ownership predicates; allow only the caller's foods or shared catalog
-- foods. Null references remain valid for custom snapshots and deleted foods.
alter policy food_logs_insert_own on public.food_logs with check (
  food_logs.user_id = (select auth.uid()) and
  (food_logs.food_id is null or exists (
    select 1 from public.foods f where f.id = food_logs.food_id
      and (f.owner_user_id = (select auth.uid()) or (f.owner_user_id is null and f.source <> 'manual'))
  ))
);
alter policy food_logs_update_own on public.food_logs with check (
  food_logs.user_id = (select auth.uid()) and
  (food_logs.food_id is null or exists (
    select 1 from public.foods f where f.id = food_logs.food_id
      and (f.owner_user_id = (select auth.uid()) or (f.owner_user_id is null and f.source <> 'manual'))
  ))
);
alter policy saved_meal_items_insert_own on public.saved_meal_items with check (
  exists (select 1 from public.saved_meals m where m.id = saved_meal_items.saved_meal_id and m.user_id = (select auth.uid()))
  and (saved_meal_items.food_id is null or exists (
    select 1 from public.foods f where f.id = saved_meal_items.food_id
      and (f.owner_user_id = (select auth.uid()) or (f.owner_user_id is null and f.source <> 'manual'))
  ))
);
alter policy saved_meal_items_update_own on public.saved_meal_items with check (
  exists (select 1 from public.saved_meals m where m.id = saved_meal_items.saved_meal_id and m.user_id = (select auth.uid()))
  and (saved_meal_items.food_id is null or exists (
    select 1 from public.foods f where f.id = saved_meal_items.food_id
      and (f.owner_user_id = (select auth.uid()) or (f.owner_user_id is null and f.source <> 'manual'))
  ))
);

-- A SECURITY INVOKER function can also be called from an existing definer
-- wrapper (replay_safe_mutation). Explicitly authorize every saved-meal food
-- in that context, before logging any items. Keep signature, grants and snapshots.
create or replace function public.log_saved_meal(p_saved_meal_id uuid, p_meal_type public.meal_type, p_logged_at timestamptz)
returns setof public.food_logs language plpgsql security invoker set search_path = '' as $$
declare current_user_id uuid := (select auth.uid());
begin
  if current_user_id is null then raise exception 'Authentication required' using errcode='42501'; end if;
  if not exists (select 1 from public.saved_meals where id=p_saved_meal_id and user_id=current_user_id) then raise exception 'Saved meal not found' using errcode='P0002'; end if;
  if exists (
    select 1 from public.saved_meal_items i
    where i.saved_meal_id = p_saved_meal_id and i.food_id is not null
      and not exists (
        select 1 from public.foods f where f.id = i.food_id
          and (f.owner_user_id = current_user_id or (f.owner_user_id is null and f.source <> 'manual'))
      )
  ) then
    raise exception 'Food access denied' using errcode='42501';
  end if;
  return query insert into public.food_logs (user_id,food_id,meal_type,food_name_snapshot,servings,serving_size_snapshot,serving_unit_snapshot,calories,protein_g,carbs_g,fat_g,logged_at)
    select current_user_id,i.food_id,p_meal_type,i.food_name_snapshot,i.servings,i.serving_size_snapshot,i.serving_unit_snapshot,
      round(i.calories*i.servings,2),round(i.protein_g*i.servings,2),round(i.carbs_g*i.servings,2),round(i.fat_g*i.servings,2),p_logged_at
    from public.saved_meal_items i where i.saved_meal_id=p_saved_meal_id order by i.position returning *;
end; $$;
