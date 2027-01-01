import {caseUuid,parseReviewedExport} from './review-fulfillment';
const sections = {
  "profile": [
    "first_name",
    "last_name",
    "display_name",
    "date_of_birth",
    "sex",
    "timezone",
    "locale",
    "unit_system",
    "onboarding_completed",
    "created_at",
    "updated_at"
  ],
  "goals": [
    "id",
    "goal_type",
    "starting_weight",
    "goal_weight",
    "height",
    "activity_level",
    "daily_calorie_target",
    "daily_protein_target",
    "daily_carbs_target",
    "daily_fat_target",
    "daily_water_target",
    "daily_step_target",
    "is_active",
    "created_at",
    "updated_at"
  ],
  "weight": [
    "id",
    "weight_kg",
    "recorded_at",
    "source",
    "notes",
    "created_at",
    "updated_at"
  ],
  "measurements": [
    "id",
    "measurement_type",
    "value",
    "recorded_at",
    "notes",
    "created_at",
    "updated_at"
  ],
  "water": [
    "id",
    "amount_ml",
    "logged_at",
    "created_at",
    "updated_at"
  ],
  "dailyCheckIns": [
    "id",
    "check_in_date",
    "mood",
    "energy",
    "hunger",
    "sleep_quality",
    "stress",
    "notes",
    "win_of_day",
    "challenge_of_day",
    "created_at",
    "updated_at"
  ],
  "weeklyCheckIns": [
    "id",
    "week_start",
    "overall_rating",
    "nutrition_rating",
    "movement_rating",
    "sleep_rating",
    "biggest_win",
    "biggest_challenge",
    "focus_next_week",
    "notes",
    "created_at",
    "updated_at"
  ],
  "habits": [
    "id",
    "name",
    "description",
    "category",
    "frequency",
    "target_per_period",
    "is_active",
    "sort_order",
    "created_at",
    "updated_at"
  ],
  "habitCompletions": [
    "id",
    "habit_id",
    "completed_on",
    "value",
    "notes",
    "created_at"
  ],
  "foods": [
    "id",
    "name",
    "brand",
    "source",
    "serving_size",
    "serving_unit",
    "calories",
    "protein_g",
    "carbs_g",
    "fat_g",
    "fiber_g",
    "sugar_g",
    "sodium_mg",
    "is_favorite",
    "created_at",
    "updated_at"
  ],
  "foodLogs": [
    "id",
    "meal_type",
    "food_name_snapshot",
    "brand_snapshot",
    "servings",
    "serving_size_snapshot",
    "serving_unit_snapshot",
    "calories",
    "protein_g",
    "carbs_g",
    "fat_g",
    "fiber_g",
    "logged_at",
    "notes",
    "created_at",
    "updated_at"
  ],
  "savedMeals": [
    "id",
    "name",
    "description",
    "created_at",
    "updated_at"
  ],
  "savedMealItems": [
    "id",
    "saved_meal_id",
    "food_name_snapshot",
    "servings",
    "serving_size_snapshot",
    "serving_unit_snapshot",
    "calories",
    "protein_g",
    "carbs_g",
    "fat_g",
    "position",
    "created_at"
  ],
  "medicationProfiles": [
    "id",
    "medication_name",
    "custom_medication_name",
    "is_active",
    "started_on",
    "prescribed_schedule",
    "usual_day_of_week",
    "usual_time",
    "notes",
    "created_at",
    "updated_at"
  ],
  "doseLogs": [
    "id",
    "medication_profile_id",
    "event_type",
    "dose_amount",
    "dose_unit",
    "taken_at",
    "injection_site",
    "notes",
    "created_at",
    "updated_at"
  ],
  "symptomLogs": [
    "id",
    "medication_profile_id",
    "logged_at",
    "appetite",
    "hunger",
    "nausea",
    "constipation",
    "diarrhea",
    "reflux",
    "fatigue",
    "headache",
    "abdominal_discomfort",
    "other_symptoms",
    "notes",
    "created_at",
    "updated_at"
  ],
  "exercises": [
    "id",
    "name",
    "description",
    "category",
    "equipment",
    "tracking_type",
    "instructions",
    "is_active",
    "created_at",
    "updated_at"
  ],
  "workoutTemplates": [
    "id",
    "name",
    "description",
    "is_active",
    "created_at",
    "updated_at"
  ],
  "workoutTemplateItems": [
    "id",
    "workout_template_id",
    "position",
    "target_sets",
    "target_reps_min",
    "target_reps_max",
    "target_duration_seconds",
    "target_distance_meters",
    "target_rest_seconds",
    "notes",
    "created_at",
    "updated_at"
  ],
  "trainingPrograms": [
    "id",
    "name",
    "description",
    "duration_weeks",
    "is_active",
    "created_at",
    "updated_at"
  ],
  "trainingProgramWorkouts": [
    "id",
    "program_id",
    "week_number",
    "day_number",
    "position",
    "created_at"
  ],
  "workoutSessions": [
    "id",
    "name_snapshot",
    "started_at",
    "completed_at",
    "status",
    "notes",
    "created_at",
    "updated_at"
  ],
  "workoutExercises": [
    "id",
    "workout_session_id",
    "exercise_name_snapshot",
    "tracking_type_snapshot",
    "position",
    "notes",
    "created_at"
  ],
  "workoutSets": [
    "id",
    "workout_session_exercise_id",
    "set_number",
    "reps",
    "weight_kg",
    "duration_seconds",
    "distance_meters",
    "rpe",
    "completed",
    "notes",
    "created_at",
    "updated_at"
  ],
  "reminderPreferences": [
    "weigh_in_enabled",
    "weigh_in_time",
    "weigh_in_days_of_week",
    "daily_check_in_enabled",
    "daily_check_in_time",
    "weekly_check_in_enabled",
    "weekly_check_in_day",
    "weekly_check_in_time",
    "habit_reminders_enabled",
    "habit_reminder_time",
    "workout_reminders_enabled",
    "workout_reminder_minutes_before",
    "workout_reminder_time",
    "glp1_journal_enabled",
    "glp1_journal_time",
    "quiet_hours_enabled",
    "quiet_hours_start",
    "quiet_hours_end",
    "updated_at"
  ],
  "coachingChoices": [
    "share_progress",
    "share_nutrition",
    "share_accountability",
    "share_glp1_summary",
    "share_glp1_details",
    "updated_at",
    "confirmed_at"
  ],
  "journeyProgress": [
    "phase",
    "step",
    "reviewed_at"
  ],
  "milestones": [
    "id",
    "milestone_type",
    "achieved_at",
    "created_at"
  ],
  "progressPhotoInventory": [
    "id",
    "photo_type",
    "recorded_at",
    "weight_kg",
    "notes",
    "created_at"
  ],
  "foodPhotoInventory": [
    "id",
    "status",
    "created_at",
    "completed_at",
    "expires_at"
  ],
  "weeklyInsightInventory": [
    "id",
    "period_start",
    "period_end",
    "timezone",
    "status",
    "generated_at",
    "created_at",
    "updated_at"
  ],
  "subscriptionHistory": [
    "status",
    "current_period_start",
    "current_period_end",
    "cancel_at_period_end",
    "trial_ends_at",
    "created_at",
    "updated_at",
    "plan"
  ]
} as const;
export const sectionNames=Object.keys(sections) as (keyof typeof sections)[];
const excluded=['media bytes and storage locations','shared conversations and coaching records','derived AI content and inputs','third-party identities and references','provider identifiers and credentials','notifications and operational audit or backup data','unreviewed fields'];
const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const stamp=(v:unknown):v is string=>typeof v==='string'&&v.length<40&&/^\d{4}-\d{2}-\d{2}T/.test(v)&&Number.isFinite(Date.parse(v));
const primitive=(v:unknown)=>v===null||typeof v==='string'||typeof v==='boolean'||(typeof v==='number'&&Number.isFinite(v));
export function parseComprehensiveExport(v:unknown,actor:string):Record<string,unknown>|null{
 if(!record(v)||v.schemaVersion!==1||v.scope!=='expanded_member_records'||v.memberId!==actor||!caseUuid(actor)||!stamp(v.generatedAt)||!record(v.sections)||Object.keys(v.sections).length!==sectionNames.length||JSON.stringify(v.excludedCategories)!==JSON.stringify(excluded))return null;
 const foundation=parseReviewedExport(v.reviewedFoundation,actor);
 if(!foundation)return null;
 let count=0;
 for(const name of sectionNames){
  const rows=v.sections[name],keys:readonly string[]=sections[name];
  if(!Array.isArray(rows)||!rows.every(row=>record(row)&&Object.keys(row).length===keys.length&&keys.every(key=>Object.prototype.hasOwnProperty.call(row,key)&&(primitive(row[key])||(key==='weigh_in_days_of_week'&&Array.isArray(row[key])&&row[key].every(x=>Number.isInteger(x)&&x>=0&&x<=6))))))return null;
  count+=rows.length;
 }
 if(count>5000)return null;
 return {schemaVersion:1,scope:'expanded_member_records',memberId:actor,generatedAt:v.generatedAt,reviewedFoundation:foundation,sections:v.sections,excludedCategories:excluded};
}
type Evidence={kind:'billing_support'|'cancellation_review';revision:number;status:string;cancelAtPeriodEnd:boolean;periodEnd:string;receiptRecordedAt:string;verifiedAt:string;scope:'sandbox_only'};
export function parseSandboxEvidence(v:unknown):Evidence[]|null{
 if(!Array.isArray(v)||v.length>2)return null;
 const rows:Evidence[]=[];
 for(const r of v){
  if(!record(r)||(r.kind!=='billing_support'&&r.kind!=='cancellation_review')||rows.some(x=>x.kind===r.kind)||typeof r.revision!=='number'||!Number.isSafeInteger(r.revision)||r.revision<1||r.scope!=='sandbox_only'||typeof r.status!=='string'||!['active','trialing','past_due','canceled','expired','incomplete'].includes(r.status)||typeof r.cancelAtPeriodEnd!=='boolean'||!stamp(r.periodEnd)||!stamp(r.receiptRecordedAt)||!stamp(r.verifiedAt))return null;
  rows.push({kind:r.kind,revision:r.revision,status:r.status,cancelAtPeriodEnd:r.cancelAtPeriodEnd,periodEnd:r.periodEnd,receiptRecordedAt:r.receiptRecordedAt,verifiedAt:r.verifiedAt,scope:r.scope});
 }
 return rows;
}
