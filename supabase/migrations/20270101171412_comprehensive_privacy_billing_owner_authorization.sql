-- Local draft: owner enrollment is a separate, explicitly provisioned authority.
create table private.privacy_review_owners (
 user_id uuid primary key references auth.users(id) on delete cascade,
 enrolled_at timestamptz not null default clock_timestamp(),
 expires_at timestamptz not null,
 revoked_at timestamptz,
 check(expires_at>enrolled_at and expires_at<=enrolled_at+interval '7 days')
);
alter table private.privacy_review_owners enable row level security;
revoke all on private.privacy_review_owners from public,anon,authenticated,service_role;
-- No seed or client-accessible enrollment. Trusted DB owner must verify authority.
create function private.lock_privacy_owner() returns timestamptz language plpgsql volatile security definer set search_path='' as $$
declare actor uuid; sid uuid; expiry timestamptz;
begin
 if current_setting('transaction_isolation')<>'read committed' then raise exception 'Owner authorization unavailable' using errcode='42501'; end if;
 actor:=auth.uid();
 perform private.require_admin_mfa();
 select expires_at into expiry from private.privacy_review_owners where user_id=actor and revoked_at is null and expires_at>clock_timestamp() for share;
 if not found then raise exception 'Owner authorization unavailable' using errcode='42501'; end if;
 perform 1 from auth.users where id=actor and (banned_until is null or banned_until<=clock_timestamp()) and not coalesce(is_anonymous,false) for share;
 if not found then raise exception 'Owner authorization unavailable' using errcode='42501'; end if;
 perform 1 from public.user_roles where user_id=actor and role='admin' for share;
 if not found then raise exception 'Owner authorization unavailable' using errcode='42501'; end if;
 sid:=(auth.jwt()->>'session_id')::uuid;
 perform 1 from auth.sessions s join auth.mfa_factors f on f.id=s.factor_id and f.user_id=s.user_id and f.status='verified' and f.factor_type='totp'
 join private.admin_mfa_approved_factors p on p.factor_id=f.id and p.operator_id=s.user_id and p.revoked_at is null
 join auth.mfa_amr_claims a on a.session_id=s.id and a.authentication_method='totp'
 where s.id=sid and s.user_id=actor and s.aal='aal2' for share of s,f,p,a;
 if not found or expiry<=clock_timestamp() then raise exception 'Owner authorization unavailable' using errcode='42501'; end if;
 perform private.require_admin_mfa();
 return expiry;
end $$;
revoke all on function private.lock_privacy_owner() from public,anon,authenticated,service_role;

create function private.owner_review_access() returns text language plpgsql security definer set search_path='' as $$
begin
 if not exists(select 1 from private.privacy_review_owners where user_id=private.tracking_actor() and revoked_at is null and expires_at>clock_timestamp()) or not private.current_user_is_admin() then return 'denied'; end if;
 return case when private.admin_mfa_is_ready() then 'ready' else 'mfa_required' end;
end $$;
create function private.owner_issue_review(p_operator uuid,p_target uuid,p_kind text,p_revision bigint,p_hours integer,p_confirm boolean)
returns uuid language plpgsql volatile security definer set search_path='' as $$
declare expiry timestamptz; result uuid; actor uuid:=auth.uid();
begin
 if p_confirm is distinct from true or p_hours is null or p_hours not in (1,4,12,24) or p_operator is null or p_target is null or p_operator=p_target or actor in (p_operator,p_target) or p_revision is null or p_revision<1 then raise exception 'Owner authorization unavailable' using errcode='42501'; end if;
 -- Sorted account locks precede request/authorization locks.
 perform private.lock_admin_accounts(p_target,p_operator);
 expiry:=private.lock_privacy_owner();
 perform 1 from public.user_roles where user_id=p_operator and role='admin' for share;
 if not found then raise exception 'Owner authorization unavailable' using errcode='42501'; end if;
 perform 1 from private.member_review_requests where user_id=p_target and kind=p_kind and revision=p_revision and state='queued_local' for update;
 if not found or exists(select 1 from private.review_case_grants where target_id=p_target and kind=p_kind and request_revision=p_revision and revoked_at is null and used_at is null and expires_at>clock_timestamp()) then raise exception 'Owner authorization unavailable' using errcode='42501'; end if;
 result:=private.issue_review_case(p_operator,p_target,actor,p_kind,p_revision,least(expiry,clock_timestamp()+make_interval(hours=>p_hours)));
 perform private.lock_privacy_owner();
 return result;
end $$;
create function private.owner_revoke_review(p_case uuid,p_confirm boolean) returns boolean language plpgsql volatile security definer set search_path='' as $$
begin
 if p_confirm is distinct from true then raise exception 'Owner authorization unavailable' using errcode='42501'; end if;
 -- Lock exact case first (same order as operator review), then the owner.
 perform 1 from private.review_case_grants where id=p_case and approved_by=auth.uid() and revoked_at is null for update;
 if not found then raise exception 'Owner authorization unavailable' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended('account:'||auth.uid()::text,0));
 perform private.lock_privacy_owner();
 return private.revoke_review_case(p_case);
end $$;

-- The old reviewed export is the authorization and shared delivery counter.
-- This function runs in the same transaction; any new projection failure rolls
-- back the successful response count and audit. No broad RLS grants.
create function private.member_comprehensive_export() returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare actor uuid; base jsonb; result jsonb; sections jsonb; total bigint;
begin
 base:=private.member_reviewed_export();
 actor:=private.tracking_actor();
 select jsonb_build_object(
'profile',(select coalesce(jsonb_agg(x.v),'[]'::jsonb) from (select jsonb_build_object('first_name',p.first_name, 'last_name',p.last_name, 'display_name',p.display_name, 'date_of_birth',p.date_of_birth, 'sex',p.sex, 'timezone',p.timezone, 'locale',p.locale, 'unit_system',p.unit_system, 'onboarding_completed',p.onboarding_completed, 'created_at',p.created_at, 'updated_at',p.updated_at) v from public.profiles p where p.id=actor order by p.id limit 5001) x),
'goals',(select coalesce(jsonb_agg(x.v),'[]'::jsonb) from (select jsonb_build_object('id',p.id, 'goal_type',p.goal_type, 'starting_weight',p.starting_weight, 'goal_weight',p.goal_weight, 'height',p.height, 'activity_level',p.activity_level, 'daily_calorie_target',p.daily_calorie_target, 'daily_protein_target',p.daily_protein_target, 'daily_carbs_target',p.daily_carbs_target, 'daily_fat_target',p.daily_fat_target, 'daily_water_target',p.daily_water_target, 'daily_step_target',p.daily_step_target, 'is_active',p.is_active, 'created_at',p.created_at, 'updated_at',p.updated_at) v from public.user_goals p where p.user_id=actor order by p.id limit 5001) x),
'weight',(select coalesce(jsonb_agg(x.v),'[]'::jsonb) from (select jsonb_build_object('id',p.id, 'weight_kg',p.weight_kg, 'recorded_at',p.recorded_at, 'source',p.source, 'notes',p.notes, 'created_at',p.created_at, 'updated_at',p.updated_at) v from public.weight_entries p where p.user_id=actor order by p.id limit 5001) x),
'measurements',(select coalesce(jsonb_agg(x.v),'[]'::jsonb) from (select jsonb_build_object('id',p.id, 'measurement_type',p.measurement_type, 'value',p.value, 'recorded_at',p.recorded_at, 'notes',p.notes, 'created_at',p.created_at, 'updated_at',p.updated_at) v from public.body_measurements p where p.user_id=actor order by p.id limit 5001) x),
'water',(select coalesce(jsonb_agg(x.v),'[]'::jsonb) from (select jsonb_build_object('id',p.id, 'amount_ml',p.amount_ml, 'logged_at',p.logged_at, 'created_at',p.created_at, 'updated_at',p.updated_at) v from public.water_logs p where p.user_id=actor order by p.id limit 5001) x),
'dailyCheckIns',(select coalesce(jsonb_agg(x.v),'[]'::jsonb) from (select jsonb_build_object('id',p.id, 'check_in_date',p.check_in_date, 'mood',p.mood, 'energy',p.energy, 'hunger',p.hunger, 'sleep_quality',p.sleep_quality, 'stress',p.stress, 'notes',p.notes, 'win_of_day',p.win_of_day, 'challenge_of_day',p.challenge_of_day, 'created_at',p.created_at, 'updated_at',p.updated_at) v from public.daily_check_ins p where p.user_id=actor order by p.id limit 5001) x),
'weeklyCheckIns',(select coalesce(jsonb_agg(x.v),'[]'::jsonb) from (select jsonb_build_object('id',p.id, 'week_start',p.week_start, 'overall_rating',p.overall_rating, 'nutrition_rating',p.nutrition_rating, 'movement_rating',p.movement_rating, 'sleep_rating',p.sleep_rating, 'biggest_win',p.biggest_win, 'biggest_challenge',p.biggest_challenge, 'focus_next_week',p.focus_next_week, 'notes',p.notes, 'created_at',p.created_at, 'updated_at',p.updated_at) v from public.weekly_check_ins p where p.user_id=actor order by p.id limit 5001) x),
'habits',(select coalesce(jsonb_agg(x.v),'[]'::jsonb) from (select jsonb_build_object('id',p.id, 'name',p.name, 'description',p.description, 'category',p.category, 'frequency',p.frequency, 'target_per_period',p.target_per_period, 'is_active',p.is_active, 'sort_order',p.sort_order, 'created_at',p.created_at, 'updated_at',p.updated_at) v from public.habits p where p.user_id=actor order by p.id limit 5001) x),
'habitCompletions',(select coalesce(jsonb_agg(x.v),'[]'::jsonb) from (select jsonb_build_object('id',p.id, 'habit_id',p.habit_id, 'completed_on',p.completed_on, 'value',p.value, 'notes',p.notes, 'created_at',p.created_at) v from public.habit_completions p join public.habits h on h.id=p.habit_id and h.user_id=actor where p.user_id=actor order by p.id limit 5001) x),
'foods',(select coalesce(jsonb_agg(x.v),'[]'::jsonb) from (select jsonb_build_object('id',p.id, 'name',p.name, 'brand',p.brand, 'source',p.source, 'serving_size',p.serving_size, 'serving_unit',p.serving_unit, 'calories',p.calories, 'protein_g',p.protein_g, 'carbs_g',p.carbs_g, 'fat_g',p.fat_g, 'fiber_g',p.fiber_g, 'sugar_g',p.sugar_g, 'sodium_mg',p.sodium_mg, 'is_favorite',p.is_favorite, 'created_at',p.created_at, 'updated_at',p.updated_at) v from public.foods p where p.owner_user_id=actor order by p.id limit 5001) x),
'foodLogs',(select coalesce(jsonb_agg(x.v),'[]'::jsonb) from (select jsonb_build_object('id',p.id, 'meal_type',p.meal_type, 'food_name_snapshot',p.food_name_snapshot, 'brand_snapshot',p.brand_snapshot, 'servings',p.servings, 'serving_size_snapshot',p.serving_size_snapshot, 'serving_unit_snapshot',p.serving_unit_snapshot, 'calories',p.calories, 'protein_g',p.protein_g, 'carbs_g',p.carbs_g, 'fat_g',p.fat_g, 'fiber_g',p.fiber_g, 'logged_at',p.logged_at, 'notes',p.notes, 'created_at',p.created_at, 'updated_at',p.updated_at) v from public.food_logs p where p.user_id=actor order by p.id limit 5001) x),
'savedMeals',(select coalesce(jsonb_agg(x.v),'[]'::jsonb) from (select jsonb_build_object('id',p.id, 'name',p.name, 'description',p.description, 'created_at',p.created_at, 'updated_at',p.updated_at) v from public.saved_meals p where p.user_id=actor order by p.id limit 5001) x),
'savedMealItems',(select coalesce(jsonb_agg(x.v),'[]'::jsonb) from (select jsonb_build_object('id',p.id, 'saved_meal_id',p.saved_meal_id, 'food_name_snapshot',p.food_name_snapshot, 'servings',p.servings, 'serving_size_snapshot',p.serving_size_snapshot, 'serving_unit_snapshot',p.serving_unit_snapshot, 'calories',p.calories, 'protein_g',p.protein_g, 'carbs_g',p.carbs_g, 'fat_g',p.fat_g, 'position',p.position, 'created_at',p.created_at) v from public.saved_meal_items p join public.saved_meals m on m.id=p.saved_meal_id where m.user_id=actor order by p.id limit 5001) x),
'medicationProfiles',(select coalesce(jsonb_agg(x.v),'[]'::jsonb) from (select jsonb_build_object('id',p.id, 'medication_name',p.medication_name, 'custom_medication_name',p.custom_medication_name, 'is_active',p.is_active, 'started_on',p.started_on, 'prescribed_schedule',p.prescribed_schedule, 'usual_day_of_week',p.usual_day_of_week, 'usual_time',p.usual_time, 'notes',p.notes, 'created_at',p.created_at, 'updated_at',p.updated_at) v from public.glp1_medication_profiles p where p.user_id=actor order by p.id limit 5001) x),
'doseLogs',(select coalesce(jsonb_agg(x.v),'[]'::jsonb) from (select jsonb_build_object('id',p.id, 'medication_profile_id',p.medication_profile_id, 'event_type',p.event_type, 'dose_amount',p.dose_amount, 'dose_unit',p.dose_unit, 'taken_at',p.taken_at, 'injection_site',p.injection_site, 'notes',p.notes, 'created_at',p.created_at, 'updated_at',p.updated_at) v from public.glp1_dose_logs p join public.glp1_medication_profiles m on m.id=p.medication_profile_id and m.user_id=actor where p.user_id=actor order by p.id limit 5001) x),
'symptomLogs',(select coalesce(jsonb_agg(x.v),'[]'::jsonb) from (select jsonb_build_object('id',p.id, 'medication_profile_id',p.medication_profile_id, 'logged_at',p.logged_at, 'appetite',p.appetite, 'hunger',p.hunger, 'nausea',p.nausea, 'constipation',p.constipation, 'diarrhea',p.diarrhea, 'reflux',p.reflux, 'fatigue',p.fatigue, 'headache',p.headache, 'abdominal_discomfort',p.abdominal_discomfort, 'other_symptoms',p.other_symptoms, 'notes',p.notes, 'created_at',p.created_at, 'updated_at',p.updated_at) v from public.glp1_symptom_logs p left join public.glp1_medication_profiles m on m.id=p.medication_profile_id and m.user_id=actor where p.user_id=actor and (p.medication_profile_id is null or m.id is not null) order by p.id limit 5001) x),
'exercises',(select coalesce(jsonb_agg(x.v),'[]'::jsonb) from (select jsonb_build_object('id',p.id, 'name',p.name, 'description',p.description, 'category',p.category, 'equipment',p.equipment, 'tracking_type',p.tracking_type, 'instructions',p.instructions, 'is_active',p.is_active, 'created_at',p.created_at, 'updated_at',p.updated_at) v from public.exercises p where p.owner_user_id=actor order by p.id limit 5001) x),
'workoutTemplates',(select coalesce(jsonb_agg(x.v),'[]'::jsonb) from (select jsonb_build_object('id',p.id, 'name',p.name, 'description',p.description, 'is_active',p.is_active, 'created_at',p.created_at, 'updated_at',p.updated_at) v from public.workout_templates p where p.owner_user_id=actor order by p.id limit 5001) x),
'workoutTemplateItems',(select coalesce(jsonb_agg(x.v),'[]'::jsonb) from (select jsonb_build_object('id',p.id, 'workout_template_id',p.workout_template_id, 'position',p.position, 'target_sets',p.target_sets, 'target_reps_min',p.target_reps_min, 'target_reps_max',p.target_reps_max, 'target_duration_seconds',p.target_duration_seconds, 'target_distance_meters',p.target_distance_meters, 'target_rest_seconds',p.target_rest_seconds, 'notes',p.notes, 'created_at',p.created_at, 'updated_at',p.updated_at) v from public.workout_template_items p join public.workout_templates t on t.id=p.workout_template_id where t.owner_user_id=actor order by p.id limit 5001) x),
'trainingPrograms',(select coalesce(jsonb_agg(x.v),'[]'::jsonb) from (select jsonb_build_object('id',p.id, 'name',p.name, 'description',p.description, 'duration_weeks',p.duration_weeks, 'is_active',p.is_active, 'created_at',p.created_at, 'updated_at',p.updated_at) v from public.training_programs p where p.owner_user_id=actor order by p.id limit 5001) x),
'trainingProgramWorkouts',(select coalesce(jsonb_agg(x.v),'[]'::jsonb) from (select jsonb_build_object('id',p.id, 'program_id',p.program_id, 'week_number',p.week_number, 'day_number',p.day_number, 'position',p.position, 'created_at',p.created_at) v from public.training_program_workouts p join public.training_programs t on t.id=p.program_id where t.owner_user_id=actor order by p.id limit 5001) x),
'workoutSessions',(select coalesce(jsonb_agg(x.v),'[]'::jsonb) from (select jsonb_build_object('id',p.id, 'name_snapshot',p.name_snapshot, 'started_at',p.started_at, 'completed_at',p.completed_at, 'status',p.status, 'notes',p.notes, 'created_at',p.created_at, 'updated_at',p.updated_at) v from public.workout_sessions p where p.user_id=actor order by p.id limit 5001) x),
'workoutExercises',(select coalesce(jsonb_agg(x.v),'[]'::jsonb) from (select jsonb_build_object('id',p.id, 'workout_session_id',p.workout_session_id, 'exercise_name_snapshot',p.exercise_name_snapshot, 'tracking_type_snapshot',p.tracking_type_snapshot, 'position',p.position, 'notes',p.notes, 'created_at',p.created_at) v from public.workout_session_exercises p join public.workout_sessions s on s.id=p.workout_session_id where s.user_id=actor order by p.id limit 5001) x),
'workoutSets',(select coalesce(jsonb_agg(x.v),'[]'::jsonb) from (select jsonb_build_object('id',p.id, 'workout_session_exercise_id',p.workout_session_exercise_id, 'set_number',p.set_number, 'reps',p.reps, 'weight_kg',p.weight_kg, 'duration_seconds',p.duration_seconds, 'distance_meters',p.distance_meters, 'rpe',p.rpe, 'completed',p.completed, 'notes',p.notes, 'created_at',p.created_at, 'updated_at',p.updated_at) v from public.workout_set_logs p join public.workout_session_exercises e on e.id=p.workout_session_exercise_id join public.workout_sessions s on s.id=e.workout_session_id where s.user_id=actor order by p.id limit 5001) x),
'reminderPreferences',(select coalesce(jsonb_agg(x.v),'[]'::jsonb) from (select jsonb_build_object('weigh_in_enabled',p.weigh_in_enabled, 'weigh_in_time',p.weigh_in_time, 'weigh_in_days_of_week',p.weigh_in_days_of_week, 'daily_check_in_enabled',p.daily_check_in_enabled, 'daily_check_in_time',p.daily_check_in_time, 'weekly_check_in_enabled',p.weekly_check_in_enabled, 'weekly_check_in_day',p.weekly_check_in_day, 'weekly_check_in_time',p.weekly_check_in_time, 'habit_reminders_enabled',p.habit_reminders_enabled, 'habit_reminder_time',p.habit_reminder_time, 'workout_reminders_enabled',p.workout_reminders_enabled, 'workout_reminder_minutes_before',p.workout_reminder_minutes_before, 'workout_reminder_time',p.workout_reminder_time, 'glp1_journal_enabled',p.glp1_journal_enabled, 'glp1_journal_time',p.glp1_journal_time, 'quiet_hours_enabled',p.quiet_hours_enabled, 'quiet_hours_start',p.quiet_hours_start, 'quiet_hours_end',p.quiet_hours_end, 'updated_at',p.updated_at) v from public.reminder_preferences p where p.user_id=actor order by p.user_id limit 5001) x),
'coachingChoices',(select coalesce(jsonb_agg(x.v),'[]'::jsonb) from (select jsonb_build_object('share_progress',p.share_progress, 'share_nutrition',p.share_nutrition, 'share_accountability',p.share_accountability, 'share_glp1_summary',p.share_glp1_summary, 'share_glp1_details',p.share_glp1_details, 'updated_at',p.updated_at, 'confirmed_at',p.confirmed_at) v from public.coaching_privacy_settings p where p.user_id=actor order by p.user_id limit 5001) x),
'journeyProgress',(select coalesce(jsonb_agg(x.v),'[]'::jsonb) from (select jsonb_build_object('phase',p.phase, 'step',p.step, 'reviewed_at',p.reviewed_at) v from public.member_journey_progress p where p.user_id=actor order by p.phase,p.step limit 5001) x),
'milestones',(select coalesce(jsonb_agg(x.v),'[]'::jsonb) from (select jsonb_build_object('id',p.id, 'milestone_type',p.milestone_type, 'achieved_at',p.achieved_at, 'created_at',p.created_at) v from public.milestones p where p.user_id=actor order by p.id limit 5001) x),
'progressPhotoInventory',(select coalesce(jsonb_agg(x.v),'[]'::jsonb) from (select jsonb_build_object('id',p.id, 'photo_type',p.photo_type, 'recorded_at',p.recorded_at, 'weight_kg',p.weight_kg, 'notes',p.notes, 'created_at',p.created_at) v from public.progress_photos p where p.user_id=actor order by p.id limit 5001) x),
'foodPhotoInventory',(select coalesce(jsonb_agg(x.v),'[]'::jsonb) from (select jsonb_build_object('id',p.id, 'status',p.status, 'created_at',p.created_at, 'completed_at',p.completed_at, 'expires_at',p.expires_at) v from public.food_photo_analyses p where p.user_id=actor order by p.id limit 5001) x),
'weeklyInsightInventory',(select coalesce(jsonb_agg(x.v),'[]'::jsonb) from (select jsonb_build_object('id',p.id, 'period_start',p.period_start, 'period_end',p.period_end, 'timezone',p.timezone, 'status',p.status, 'generated_at',p.generated_at, 'created_at',p.created_at, 'updated_at',p.updated_at) v from public.weekly_insights p where p.user_id=actor order by p.id limit 5001) x),
'subscriptionHistory',(select coalesce(jsonb_agg(x.v),'[]'::jsonb) from (select jsonb_build_object('status',p.status, 'current_period_start',p.current_period_start, 'current_period_end',p.current_period_end, 'cancel_at_period_end',p.cancel_at_period_end, 'trial_ends_at',p.trial_ends_at, 'created_at',p.created_at, 'updated_at',p.updated_at, 'plan',l.code) v from public.user_subscriptions p join public.plans l on l.id=p.plan_id where p.user_id=actor order by p.id limit 5001) x)) into sections;
 select sum(jsonb_array_length(value)) into total from jsonb_each(sections);
 if total>5000 then raise exception 'Comprehensive export exceeds local scope' using errcode='54000'; end if;
 result:=jsonb_build_object('schemaVersion',1,'scope','expanded_member_records','memberId',actor,'generatedAt',clock_timestamp(),
 'reviewedFoundation',base,'sections',sections,
 'excludedCategories',jsonb_build_array('media bytes and storage locations','shared conversations and coaching records','derived AI content and inputs','third-party identities and references','provider identifiers and credentials','notifications and operational audit or backup data','unreviewed fields'));
 if octet_length(result::text)>4*1024*1024 then raise exception 'Comprehensive export exceeds local scope' using errcode='54000'; end if;
 perform private.tracking_actor();
 return result;
end $$;
create table private.review_sandbox_billing_evidence (
 case_id uuid primary key references private.review_case_resolutions(case_id) on delete cascade,
 status text not null check(status in ('active','trialing','past_due','canceled','expired','incomplete')),
 cancel_at_period_end boolean not null,
 period_end timestamptz not null,
 receipt_recorded_at timestamptz not null,
 verified_at timestamptz not null default clock_timestamp()
);
alter table private.review_sandbox_billing_evidence enable row level security;
revoke all on private.review_sandbox_billing_evidence from public,anon,authenticated,service_role;
create function private.admin_resolve_sandbox_billing(p_case uuid,p_confirm boolean) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare g private.review_case_grants; b tfk_stripe_sandbox.bindings; receipt tfk_stripe_sandbox.event_receipts; result jsonb;
begin
 if p_confirm is distinct from true then raise exception 'Billing evidence unavailable' using errcode='42501'; end if;
 g:=private.lock_review_case(p_case);
 if g.kind not in ('billing_support','cancellation_review') then raise exception 'Billing evidence unavailable' using errcode='42501'; end if;
 perform 1 from tfk_stripe_sandbox.allowed_users u where u.user_id=g.target_id and enabled and expires_at>clock_timestamp() for share;
 if not found then raise exception 'Billing evidence unavailable' using errcode='42501'; end if;
 select * into b from tfk_stripe_sandbox.bindings where user_id=g.target_id and checkout_state='complete' and fence is null and subscription_status is not null for share;
 if not found then raise exception 'Billing evidence unavailable' using errcode='42501'; end if;
 -- Reject unresolved or dead-lettered events and nonmatching identity. Do not
 -- equate event timestamps with canonical read time: require recent commit.
 if exists(select 1 from tfk_stripe_sandbox.event_identities i left join tfk_stripe_sandbox.event_receipts e on e.event_id=i.event_id where i.binding_id=b.binding_id and e.event_id is null)
 then raise exception 'Billing evidence unavailable' using errcode='42501'; end if;
 select e.* into receipt from tfk_stripe_sandbox.event_receipts e
 where e.binding_id=b.binding_id and e.customer_id=b.customer_id and e.subscription_id=b.subscription_id
 order by e.recorded_at desc,e.event_id desc limit 1 for share of e;
 if not found or receipt.recorded_at not between clock_timestamp()-interval '15 minutes' and clock_timestamp()+interval '5 seconds'
 then raise exception 'Billing evidence unavailable' using errcode='42501'; end if;
 perform 1 from tfk_stripe_sandbox.recovery_jobs where event_id=receipt.event_id and state='completed' for share;
 if not found then raise exception 'Billing evidence unavailable' using errcode='42501'; end if;
 result:=private.admin_review_case(p_case,true);
 if receipt.recorded_at<clock_timestamp()-interval '15 minutes' or not exists(select 1 from tfk_stripe_sandbox.allowed_users where user_id=g.target_id and enabled and expires_at>clock_timestamp()) then raise exception 'Billing evidence unavailable' using errcode='42501'; end if;
 insert into private.review_sandbox_billing_evidence(case_id,status,cancel_at_period_end,period_end,receipt_recorded_at)
 values(g.id,b.subscription_status,b.cancel_at_period_end,b.period_end,receipt.recorded_at);
 return result;
end $$;
create function private.member_sandbox_billing_evidence() returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=private.tracking_actor(); result jsonb;
begin
 select coalesce(jsonb_agg(jsonb_build_object('kind',r.kind,'revision',r.request_revision,'status',e.status,'cancelAtPeriodEnd',e.cancel_at_period_end,'periodEnd',e.period_end,'receiptRecordedAt',e.receipt_recorded_at,'verifiedAt',e.verified_at,'scope','sandbox_only') order by r.kind),'[]'::jsonb) into result
 from private.review_sandbox_billing_evidence e join private.review_case_resolutions r on r.case_id=e.case_id
 join private.member_review_requests q on q.user_id=r.user_id and q.kind=r.kind and q.revision=r.request_revision and q.state='queued_local'
 join private.review_case_grants g on g.id=r.case_id and g.revoked_at is null
 where r.user_id=actor;
 return result;
end $$;

revoke all on function private.owner_review_access() from public,anon,authenticated,service_role;
grant execute on function private.owner_review_access() to authenticated;
create function public.tfk_owner_review_access() returns text language sql security invoker set search_path='' as $$select private.owner_review_access()$$;
revoke all on function public.tfk_owner_review_access() from public,anon,authenticated,service_role;
grant execute on function public.tfk_owner_review_access() to authenticated;

revoke all on function private.owner_issue_review(uuid,uuid,text,bigint,integer,boolean) from public,anon,authenticated,service_role;
grant execute on function private.owner_issue_review(uuid,uuid,text,bigint,integer,boolean) to authenticated;
create function public.tfk_owner_issue_review(p_operator uuid,p_target uuid,p_kind text,p_revision bigint,p_hours integer,p_confirm boolean) returns uuid language sql security invoker set search_path='' as $$select private.owner_issue_review(p_operator,p_target,p_kind,p_revision,p_hours,p_confirm)$$;
revoke all on function public.tfk_owner_issue_review(uuid,uuid,text,bigint,integer,boolean) from public,anon,authenticated,service_role;
grant execute on function public.tfk_owner_issue_review(uuid,uuid,text,bigint,integer,boolean) to authenticated;

revoke all on function private.owner_revoke_review(uuid,boolean) from public,anon,authenticated,service_role;
grant execute on function private.owner_revoke_review(uuid,boolean) to authenticated;
create function public.tfk_owner_revoke_review(p_case uuid,p_confirm boolean) returns boolean language sql security invoker set search_path='' as $$select private.owner_revoke_review(p_case,p_confirm)$$;
revoke all on function public.tfk_owner_revoke_review(uuid,boolean) from public,anon,authenticated,service_role;
grant execute on function public.tfk_owner_revoke_review(uuid,boolean) to authenticated;

revoke all on function private.member_comprehensive_export() from public,anon,authenticated,service_role;
grant execute on function private.member_comprehensive_export() to authenticated;
create function public.tfk_member_comprehensive_export() returns jsonb language sql security invoker set search_path='' as $$select private.member_comprehensive_export()$$;
revoke all on function public.tfk_member_comprehensive_export() from public,anon,authenticated,service_role;
grant execute on function public.tfk_member_comprehensive_export() to authenticated;

revoke all on function private.admin_resolve_sandbox_billing(uuid,boolean) from public,anon,authenticated,service_role;
grant execute on function private.admin_resolve_sandbox_billing(uuid,boolean) to authenticated;
create function public.tfk_admin_resolve_sandbox_billing(p_case uuid,p_confirm boolean) returns jsonb language sql security invoker set search_path='' as $$select private.admin_resolve_sandbox_billing(p_case,p_confirm)$$;
revoke all on function public.tfk_admin_resolve_sandbox_billing(uuid,boolean) from public,anon,authenticated,service_role;
grant execute on function public.tfk_admin_resolve_sandbox_billing(uuid,boolean) to authenticated;

revoke all on function private.member_sandbox_billing_evidence() from public,anon,authenticated,service_role;
grant execute on function private.member_sandbox_billing_evidence() to authenticated;
create function public.tfk_member_sandbox_billing_evidence() returns jsonb language sql security invoker set search_path='' as $$select private.member_sandbox_billing_evidence()$$;
revoke all on function public.tfk_member_sandbox_billing_evidence() from public,anon,authenticated,service_role;
grant execute on function public.tfk_member_sandbox_billing_evidence() to authenticated;
