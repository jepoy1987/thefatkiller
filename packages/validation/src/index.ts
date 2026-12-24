import { z } from 'zod';

// Preserve valid Zod 3 minute-precision and compact-offset timestamp inputs,
// without changing the stored value. Zod 4 still rejects invalid dates/offsets.
const isoTimestampWithSeconds = z.iso.datetime({ offset: true });
const isoTimestampWithMinutes = z.iso.datetime({ offset: true, precision: -1 });
const compatibleOffsetTimestamp = z.string().refine(value => {
  const normalized = value.replace(/([+-]\d{2})(\d{2})$/, '$1:$2');
  return isoTimestampWithSeconds.safeParse(normalized).success ||
    isoTimestampWithMinutes.safeParse(normalized).success;
}, 'Invalid datetime');

// z.guid() preserves the canonical UUID-shape acceptance of Zod 3's .uuid().
export const coachGoalCategorySchema = z.enum(['nutrition','hydration','movement','sleep','mindset','progress','accountability','custom']);
export const coachGoalPrioritySchema = z.enum(['low','normal','high']);
export const coachGoalSchema = z.object({ client_id:z.guid(), title:z.string().trim().min(3,'Use a meaningful goal title.').max(120), description:z.string().trim().max(1000).optional(), category:coachGoalCategorySchema, target_date:z.union([z.literal(''),z.string().date()]).optional(), priority:coachGoalPrioritySchema, client_visible:z.coerce.boolean().default(false) });
export const coachNoteSchema = z.object({ client_id:z.guid(), note:z.string().trim().min(3,'Add a meaningful note.').max(2000), client_visible:z.coerce.boolean().default(false) });
export const coachingPrivacySchema = z.object({ share_progress:z.coerce.boolean(), share_nutrition:z.coerce.boolean(), share_accountability:z.coerce.boolean(), share_glp1_summary:z.coerce.boolean(), share_glp1_details:z.literal(false).default(false) });
import type { UnitSystem } from '@tfk/types';

const KG_PER_LB = 0.45359237;
const CM_PER_INCH = 2.54;
const ML_PER_FL_OZ = 29.5735295625;
const round = (value: number, decimals = 2) => Number(value.toFixed(decimals));

export const weightToKilograms = (value: number, units: UnitSystem) => round(units === 'imperial' ? value * KG_PER_LB : value);
export const weightFromKilograms = (value: number, units: UnitSystem) => round(units === 'imperial' ? value / KG_PER_LB : value, 1);
export const heightToCentimeters = (value: number, units: UnitSystem) => round(units === 'imperial' ? value * CM_PER_INCH : value);
export const heightFromCentimeters = (value: number, units: UnitSystem) => round(units === 'imperial' ? value / CM_PER_INCH : value, 1);
export const waterToMilliliters = (value: number, units: UnitSystem) => Math.round(units === 'imperial' ? value * ML_PER_FL_OZ : value);
export const waterFromMilliliters = (value: number, units: UnitSystem) => round(units === 'imperial' ? value / ML_PER_FL_OZ : value, 1);
export const weightLabel = (units: UnitSystem) => units === 'imperial' ? 'lb' : 'kg';
export const heightLabel = (units: UnitSystem) => units === 'imperial' ? 'in' : 'cm';
export const waterLabel = (units: UnitSystem) => units === 'imperial' ? 'fl oz' : 'ml';

export const unitSystemSchema = z.enum(['metric', 'imperial']);
export const roleSchema = z.enum(['user', 'coach', 'admin']);
export const planCodeSchema = z.enum(['free', 'premium', 'coach']);
export const subscriptionStatusSchema = z.enum(['active', 'trialing', 'past_due', 'canceled', 'expired', 'incomplete']);
export const billingProviderSchema = z.enum(['internal', 'stripe', 'apple', 'google', 'manual']);
export const featureCodeSchema = z.enum(['progress_tracking', 'nutrition_tracking', 'water_tracking', 'habits', 'daily_check_ins', 'weekly_check_ins', 'tfk_score', 'progress_photos', 'advanced_reports', 'coach_access', 'ai_insights', 'glp1_journal', 'workouts']);
export const entitlementLimitsSchema = z.record(z.string(), z.union([z.number().nonnegative(), z.string(), z.boolean(), z.null()]));
export const goalTypeSchema = z.enum(['lose_weight', 'maintain_weight', 'gain_weight']);
export const activityLevelSchema = z.enum(['sedentary', 'lightly_active', 'moderately_active', 'very_active', 'extra_active']);
export const progressSourceSchema = z.enum(['manual', 'import', 'apple_health', 'health_connect', 'coach']);
export const measurementTypeSchema = z.enum(['waist', 'hips', 'chest', 'neck', 'left_arm', 'right_arm', 'left_thigh', 'right_thigh', 'body_fat']);
export const progressPhotoTypeSchema = z.enum(['front', 'side', 'back', 'other']);
export const weightEntrySchema = z.object({ id: z.guid().optional(), weight: z.coerce.number().positive('Weight must be greater than zero.'), recorded_at: z.string().min(1), notes: z.string().max(500).optional() });
export const bodyMeasurementSchema = z.object({ id: z.guid().optional(), measurement_type: measurementTypeSchema, value: z.coerce.number().nonnegative('Measurement cannot be negative.'), recorded_at: z.string().min(1), notes: z.string().max(500).optional() });
export const progressPhotoSchema = z.object({ photo_type: progressPhotoTypeSchema, recorded_at: z.string().min(1), weight: z.union([z.literal(''), z.coerce.number().positive()]).optional(), notes: z.string().max(500).optional() });
export const foodSourceSchema = z.enum(['manual', 'system', 'provider', 'barcode']);
export const mealTypeSchema = z.enum(['breakfast', 'lunch', 'dinner', 'snack']);
export const servingUnitSchema = z.enum(['g', 'ml', 'oz', 'cup', 'tbsp', 'tsp', 'piece', 'serving', 'other']);
const nutritionNumber = z.coerce.number().nonnegative('Nutrition values cannot be negative.');
export const foodSchema = z.object({ name: z.string().trim().min(1, 'Food name is required.').max(120), brand: z.string().trim().max(120).optional(), serving_size: z.coerce.number().positive('Serving size must be greater than zero.'), serving_unit: servingUnitSchema, calories: nutritionNumber, protein_g: nutritionNumber, carbs_g: nutritionNumber, fat_g: nutritionNumber, fiber_g: z.union([z.literal(''), nutritionNumber]).optional() });
export const foodLogSchema = z.object({ food_id: z.guid(), meal_type: mealTypeSchema, servings: z.coerce.number().positive('Servings must be greater than zero.'), logged_at: z.string().min(1, 'Log time is required.'), notes: z.string().max(500).optional() });
export const quickAddSchema = z.object({ name: z.string().trim().min(1, 'Description is required.').max(120), meal_type: mealTypeSchema, calories: nutritionNumber, protein_g: nutritionNumber.default(0), carbs_g: nutritionNumber.default(0), fat_g: nutritionNumber.default(0), logged_at: z.string().min(1), notes: z.string().max(500).optional() });
export const savedMealSchema = z.object({ name: z.string().trim().min(1, 'Meal name is required.').max(120), description: z.string().max(500).optional(), food_ids: z.array(z.guid()).min(1, 'Choose at least one food.') });
export const savedMealDetailsSchema = z.object({ id: z.guid(), name: z.string().trim().min(1, 'Meal name is required.').max(120), description: z.string().max(500).optional() });
export const waterLogSchema = z.object({ amount: z.coerce.number().positive('Water amount must be greater than zero.'), unit_system: unitSystemSchema, logged_at: z.string().min(1) });
export const updateFoodLogSchema = z.object({ id: z.guid(), meal_type: mealTypeSchema, servings: z.coerce.number().positive('Servings must be greater than zero.'), logged_at: z.string().min(1), notes: z.string().max(500).optional() });
export const habitCategorySchema = z.enum(['nutrition','hydration','movement','sleep','mindset','medication','custom']);
export const habitFrequencySchema = z.enum(['daily','weekly']);
const isoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a valid date.');
const ratingSchema = z.coerce.number().int().min(1, 'Choose a rating from 1 to 5.').max(5, 'Choose a rating from 1 to 5.');
const optionalRatingSchema = z.union([z.literal(''), ratingSchema]).optional();
export const habitSchema = z.object({ id: z.guid().optional(), name: z.string().trim().min(1, 'Habit name is required.').max(120), description: z.string().trim().max(500).optional(), category: habitCategorySchema, frequency: habitFrequencySchema, target_per_period: z.coerce.number().int().min(1).max(100).default(1), sort_order: z.coerce.number().int().nonnegative().default(0) });
export const habitCompletionSchema = z.object({ habit_id: z.guid(), completed_on: isoDateSchema, notes: z.string().trim().max(500).optional(), value: z.union([z.literal(''), z.coerce.number().nonnegative()]).optional() });
export const dailyCheckInSchema = z.object({ check_in_date: isoDateSchema, mood: optionalRatingSchema, energy: optionalRatingSchema, hunger: optionalRatingSchema, sleep_quality: optionalRatingSchema, stress: optionalRatingSchema, win_of_day: z.string().trim().max(500).optional(), challenge_of_day: z.string().trim().max(500).optional(), notes: z.string().trim().max(1000).optional() });
export const weeklyCheckInSchema = z.object({ week_start: isoDateSchema, overall_rating: optionalRatingSchema, nutrition_rating: optionalRatingSchema, movement_rating: optionalRatingSchema, sleep_rating: optionalRatingSchema, biggest_win: z.string().trim().max(500).optional(), biggest_challenge: z.string().trim().max(500).optional(), focus_next_week: z.string().trim().max(500).optional(), notes: z.string().trim().max(1000).optional() });
export const glp1MedicationSchema = z.enum(['semaglutide', 'tirzepatide', 'liraglutide', 'other']);
export const glp1ScheduleSchema = z.enum(['daily', 'weekly', 'other']);
export const glp1DoseEventTypeSchema = z.enum(['taken', 'missed', 'skipped']);
export const glp1DoseUnitSchema = z.enum(['mg', 'mcg', 'units', 'other']);
export const glp1InjectionSiteSchema = z.enum(['abdomen', 'thigh', 'upper_arm', 'other', 'not_applicable']);
const optionalText = (max: number) => z.string().trim().max(max).optional();
const optionalGLP1Rating = z.union([z.literal(''), ratingSchema]).optional();
export const glp1MedicationProfileSchema = z.object({
  id: z.union([z.literal(''), z.guid()]).optional(), medication_name: glp1MedicationSchema,
  custom_medication_name: optionalText(100), started_on: z.union([z.literal(''), isoDateSchema]).optional(),
  prescribed_schedule: z.union([z.literal(''), glp1ScheduleSchema]).optional(),
  usual_day_of_week: z.union([z.literal(''), z.coerce.number().int().min(1).max(7)]).optional(),
  usual_time: z.string().regex(/^$|^([01]\d|2[0-3]):[0-5]\d$/, 'Choose a valid time.').optional(), notes: optionalText(1000),
}).superRefine((value, context) => {
  if (value.medication_name === 'other' && !value.custom_medication_name) context.addIssue({ code: z.ZodIssueCode.custom, path: ['custom_medication_name'], message: 'Enter the medication name.' });
  if (value.prescribed_schedule !== 'weekly' && value.usual_day_of_week !== '' && value.usual_day_of_week != null) context.addIssue({ code: z.ZodIssueCode.custom, path: ['usual_day_of_week'], message: 'A usual day applies only to a weekly schedule.' });
});
export const glp1DoseLogSchema = z.object({
  id: z.union([z.literal(''), z.guid()]).optional(), medication_profile_id: z.guid(), event_type: glp1DoseEventTypeSchema,
  dose_amount: z.union([z.literal(''), z.coerce.number().positive('Dose must be greater than zero.')]).optional(),
  dose_unit: z.union([z.literal(''), glp1DoseUnitSchema]).optional(), taken_at: z.string().min(1, 'Date and time are required.'),
  injection_site: z.union([z.literal(''), glp1InjectionSiteSchema]).optional(), notes: optionalText(1000),
}).superRefine((value, context) => {
  if (value.event_type === 'taken' && value.dose_amount === '') context.addIssue({ code: z.ZodIssueCode.custom, path: ['dose_amount'], message: 'Dose is required for a Taken entry.' });
  if (value.event_type === 'taken' && !value.dose_unit) context.addIssue({ code: z.ZodIssueCode.custom, path: ['dose_unit'], message: 'Dose unit is required for a Taken entry.' });
});
export const glp1SymptomLogSchema = z.object({
  medication_profile_id: z.union([z.literal(''), z.guid()]).optional(), dose_log_id: z.union([z.literal(''), z.guid()]).optional(),
  logged_at: z.string().min(1, 'Date and time are required.'), appetite: optionalGLP1Rating, hunger: optionalGLP1Rating,
  nausea: optionalGLP1Rating, constipation: optionalGLP1Rating, diarrhea: optionalGLP1Rating, reflux: optionalGLP1Rating,
  fatigue: optionalGLP1Rating, headache: optionalGLP1Rating, abdominal_discomfort: optionalGLP1Rating,
  other_symptoms: optionalText(500), notes: optionalText(1000),
});

export const emailSchema = z.string().email();

export const newPasswordSchema = z.string()
  .min(12, 'Password must be at least 12 characters.')
  .regex(/[a-z]/, 'Password must include a lowercase letter.')
  .regex(/[A-Z]/, 'Password must include an uppercase letter.')
  .regex(/[0-9]/, 'Password must include a number.')
  .regex(/[^A-Za-z0-9]/, 'Password must include a symbol.');

export const signupSchema = z.object({
  email: emailSchema,
  password: newPasswordSchema,
  first_name: z.string().min(1).max(80).optional(),
  last_name: z.string().min(1).max(80).optional(),
  display_name: z.string().min(1).max(80).optional(),
});

export const loginSchema = z.object({
  email: emailSchema,
  // Existing credentials must remain usable after the creation policy changes.
  password: z.string().min(1, 'Password is required.'),
});

export const resetPasswordSchema = z.object({
  password: newPasswordSchema,
  confirm_password: z.string().min(1, 'Confirm your new password.'),
}).refine((value) => value.password === value.confirm_password, {
  message: 'Passwords do not match.', path: ['confirm_password'],
});

export const profileSchema = z.object({
  first_name: z.string().max(80).nullable().optional(),
  last_name: z.string().max(80).nullable().optional(),
  display_name: z.string().max(80).nullable().optional(),
  date_of_birth: z.string().nullable().optional(),
  sex: z.string().max(30).nullable().optional(),
  timezone: z.string().max(64).optional(),
  locale: z.string().max(16).optional(),
  unit_system: unitSystemSchema.optional(),
});

export const goalTargetsSchema = z.object({
  goal_type: goalTypeSchema.default('lose_weight'),
  starting_weight: z.coerce.number().positive('Starting weight must be greater than zero.'),
  goal_weight: z.coerce.number().positive('Goal weight must be greater than zero.'),
  height: z.coerce.number().positive('Height must be greater than zero.'),
  activity_level: activityLevelSchema,
  daily_calorie_target: z.coerce.number().int('Calories must be a whole number.').positive('Calorie target must be greater than zero.'),
  daily_protein_target: z.coerce.number().nonnegative('Protein target cannot be negative.'),
  daily_carbs_target: z.coerce.number().nonnegative('Carbohydrate target cannot be negative.'),
  daily_fat_target: z.coerce.number().nonnegative('Fat target cannot be negative.'),
  daily_water_target: z.coerce.number().positive('Water target must be greater than zero.'),
  daily_step_target: z.coerce.number().int('Steps must be a whole number.').nonnegative('Step target cannot be negative.'),
});

export const onboardingSchema = z.object({
  first_name: z.string().min(1).max(80),
  last_name: z.string().min(1).max(80),
  display_name: z.string().min(1).max(80),
  date_of_birth: z.string().min(1),
  unit_system: unitSystemSchema,
  timezone: z.string().max(64).optional(),
  locale: z.string().max(16).optional(),
}).and(goalTargetsSchema);

export const goalSettingsSchema = goalTargetsSchema.omit({ starting_weight: true, height: true }).extend({
  unit_system: unitSystemSchema,
});

export const onboardingBasicSchema = onboardingSchema;

export type SignupInput = z.infer<typeof signupSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type ProfileInput = z.infer<typeof profileSchema>;
export type OnboardingInput = z.infer<typeof onboardingSchema>;
export type OnboardingBasicInput = OnboardingInput;
export type GoalTargetsInput = z.infer<typeof goalTargetsSchema>;
export type GoalSettingsInput = z.infer<typeof goalSettingsSchema>;
export type FoodInput = z.infer<typeof foodSchema>;
export type FoodLogInput = z.infer<typeof foodLogSchema>;
export type QuickAddInput = z.infer<typeof quickAddSchema>;
export type SavedMealInput = z.infer<typeof savedMealSchema>;
export type SavedMealDetailsInput = z.infer<typeof savedMealDetailsSchema>;
export type WaterLogInput = z.infer<typeof waterLogSchema>;
export type HabitInput = z.infer<typeof habitSchema>;
export type HabitCompletionInput = z.infer<typeof habitCompletionSchema>;
export type DailyCheckInInput = z.infer<typeof dailyCheckInSchema>;
export type WeeklyCheckInInput = z.infer<typeof weeklyCheckInSchema>;
export type GLP1MedicationProfileInput = z.infer<typeof glp1MedicationProfileSchema>;
export type GLP1DoseLogInput = z.infer<typeof glp1DoseLogSchema>;
export type GLP1SymptomLogInput = z.infer<typeof glp1SymptomLogSchema>;
export const exerciseCategories = ['strength','cardio','mobility','conditioning','core','other'] as const;
export const exerciseEquipment = ['none','barbell','dumbbell','kettlebell','machine','cable','band','bodyweight','cardio_machine','other'] as const;
export const exerciseTrackingTypes = ['sets_reps','duration','distance','duration_distance','bodyweight','other'] as const;
const optionalNumber=(max:number,integer=false)=>z.preprocess(v=>v===''||v==null?null:v,(integer?z.coerce.number().int():z.coerce.number()).positive().max(max).nullable());
const text=(max:number)=>z.string().trim().max(max).optional();
export const exerciseSchema=z.object({id:z.guid().optional(),name:z.string().trim().min(2).max(120),description:text(1000),category:z.enum(exerciseCategories),equipment:z.enum(exerciseEquipment),tracking_type:z.enum(exerciseTrackingTypes),instructions:text(2000)}).strict();
export const workoutTemplateItemSchema=z.object({exercise_id:z.guid(),target_sets:optionalNumber(100,true),target_reps_min:optionalNumber(10000,true),target_reps_max:optionalNumber(10000,true),target_duration_seconds:optionalNumber(86400,true),target_distance_meters:optionalNumber(1000000),target_rest_seconds:z.preprocess(v=>v===''||v==null?null:v,z.coerce.number().int().min(0).max(3600).nullable()),notes:text(1000)}).strict().refine(v=>v.target_reps_min==null||v.target_reps_max==null||v.target_reps_max>=v.target_reps_min,{message:'Maximum reps must be at least minimum reps.',path:['target_reps_max']});
export const workoutTemplateSchema=z.object({id:z.guid().optional(),name:z.string().trim().min(2).max(120),description:text(1000),items:z.array(workoutTemplateItemSchema).min(1).max(30)}).strict();
export const workoutAssignmentSchema=z.object({client_id:z.guid().optional(),workout_template_id:z.guid(),assigned_for:z.string().date().nullable().optional(),due_at:compatibleOffsetTimestamp.nullable().optional(),notes:text(1000)}).strict();
export const workoutSetSchema=z.object({session_exercise_id:z.guid(),set_number:z.coerce.number().int().min(1).max(100),reps:optionalNumber(10000),weight_kg:optionalNumber(2000),duration_seconds:optionalNumber(86400,true),distance_meters:optionalNumber(1000000),rpe:z.preprocess(v=>v===''||v==null?null:v,z.coerce.number().min(1).max(10).nullable()),completed:z.boolean().default(true),notes:text(1000)}).strict().refine(v=>v.reps!=null||v.duration_seconds!=null||v.distance_meters!=null,{message:'Enter reps, duration, or distance.'});
export const trainingProgramSchema=z.object({id:z.guid().optional(),name:z.string().trim().min(2).max(120),description:text(1000),duration_weeks:optionalNumber(104,true),workouts:z.array(z.object({workout_template_id:z.guid(),week_number:optionalNumber(104,true),day_number:optionalNumber(7,true)}).strict()).min(1).max(60)}).strict();

const count = z.number().int().nonnegative();
const value = z.number().finite().nonnegative().nullable();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const categories = ['progress', 'nutrition', 'hydration', 'habits', 'daily_check_ins', 'weekly_check_ins', 'training', 'coaching', 'score'] as const;
export const weeklyInsightInputSchema = z.object({
  period: z.object({ start: date, end: date, dates: z.array(date).length(7), timezone: z.string().min(1).max(100), includes_today: z.literal(true), as_of: compatibleOffsetTimestamp }).strict(),
  profile: z.object({ unit_system: z.enum(['metric','imperial']), goal_type: z.enum(['lose_weight','maintain_weight','gain_weight']).nullable() }).strict(),
  availability: z.object(Object.fromEntries(categories.map(key => [key,z.boolean()])) as Record<typeof categories[number], z.ZodBoolean>).strict(),
  progress: z.object({ starting_weight: value, latest_weight: value, change: z.number().finite().nullable(), weigh_ins: count, weight_unit: z.enum(['kg','lb']) }).strict().nullable(),
  nutrition: z.object({ logged_days: count.max(7), calorie_target_days: count.max(7).nullable(), protein_target_days: count.max(7).nullable(), calorie_target: value, protein_target_g: value }).strict().nullable(),
  hydration: z.object({ logged_days: count.max(7), target_days: count.max(7).nullable(), target_ml: value }).strict().nullable(),
  habits: z.object({ opportunities: count, completed: count, completion_pct: z.number().min(0).max(100).nullable() }).strict().nullable(),
  daily_check_ins: z.object({ completed_days: count.max(7) }).strict().nullable(),
  weekly_check_ins: z.object({ completed_weeks: count.max(2), eligible_weeks: count.min(1).max(2) }).strict().nullable(),
  training: z.object({ assigned: count, assigned_completed: count, completed: count, completed_days: count.max(7) }).strict().nullable(),
  coaching: z.object({ active_goals: count, completed_goals: count }).strict().nullable(),
  score: z.object({ overall: count.max(100), label: z.enum(['Excellent','Strong','Building','Inconsistent','Needs attention']), breakdown: z.object({ nutrition:count.max(30),hydration:count.max(15),habits:count.max(30),checkIns:count.max(15),progress:count.max(10) }).strict(), windowDays:z.literal(7) }).strict().nullable(),
}).strict().superRefine((input,ctx) => {
  for (const category of categories) if (input.availability[category] !== (input[category] !== null)) ctx.addIssue({code:'custom',message:'Availability must match supplied categories',path:[category]});
  const expected = Array.from({length:7},(_,i)=>{const d=new Date(input.period.start+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+i);return Number.isNaN(d.valueOf())?'':d.toISOString().slice(0,10);});
  if (expected.join()!==input.period.dates.join() || expected[6]!==input.period.end) ctx.addIssue({code:'custom',message:'Exactly seven consecutive local dates required'});
});
const insightText = (max:number) => z.string().trim().min(1).max(max).refine(s=>!/[<>]|https?:\/\/|```/.test(s),'Plain text only');
const evidenceItem = z.object({ title:insightText(100), evidence:insightText(240), category:z.enum(categories) }).strict();
export const weeklyInsightOutputSchema = z.object({
  headline:insightText(120),summary:insightText(700),wins:z.array(evidenceItem).max(4),watch_items:z.array(evidenceItem).max(4),
  next_week_focus:z.array(z.object({title:insightText(100),reason:insightText(240),category:z.enum(categories)}).strict()).min(1).max(3),
  data_gaps:z.array(insightText(240)).max(12),
}).strict();

/** Calendar-only dates. The caller supplies today from the authenticated profile timezone. */
export const reportPeriodSchema = z.object({
 preset:z.enum(['7','30','90','custom']), start:z.string().date(), end:z.string().date(), today:z.string().date(),
}).strict().superRefine((period,ctx)=>{
 const days=Math.round((Date.parse(period.end+'T12:00:00Z')-Date.parse(period.start+'T12:00:00Z'))/86400000)+1;
 if(period.start<'1900-01-01'||days<1||days>365)ctx.addIssue({code:'custom',path:['start'],message:'Choose an ordered range of 1 to 365 days, starting in 1900 or later.'});
 if(period.end>period.today)ctx.addIssue({code:'custom',path:['end'],message:'End date cannot be in the future for this timezone.'});
 if(period.preset!=='custom'&&(days!==Number(period.preset)||period.end!==period.today))ctx.addIssue({code:'custom',path:['preset'],message:'Preset dates must end today and match the selected duration.'});
});

const reminderTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a time in HH:mm format.');
export const reminderPreferencesSchema = z.object({
 weigh_in_enabled:z.boolean(), weigh_in_time:reminderTime,
 weigh_in_days_of_week:z.array(z.number().int().min(0).max(6)).min(1).max(7).refine(days=>new Set(days).size===days.length,'Choose each weekday only once.'),
 daily_check_in_enabled:z.boolean(),daily_check_in_time:reminderTime,
 weekly_check_in_enabled:z.boolean(),weekly_check_in_day:z.number().int().min(0).max(6),weekly_check_in_time:reminderTime,
 habit_reminders_enabled:z.boolean(),habit_reminder_time:reminderTime,
 workout_reminders_enabled:z.boolean(),workout_reminder_minutes_before:z.number().int().min(0).max(1440),workout_reminder_time:reminderTime,
 glp1_journal_enabled:z.boolean(),glp1_journal_time:reminderTime,
 quiet_hours_enabled:z.boolean(),quiet_hours_start:reminderTime,quiet_hours_end:reminderTime,
}).strict().superRefine((p,ctx)=>{if(p.quiet_hours_enabled&&p.quiet_hours_start===p.quiet_hours_end)ctx.addIssue({code:z.ZodIssueCode.custom,path:['quiet_hours_end'],message:'Quiet hours must have different start and end times.'});});

const nutrient = z.number().finite().min(0).max(10000);
export const foodPortionSchema = z.object({amount:z.number().finite().min(0.01).max(10000),unit:z.enum(['g','ml','oz','cup','tbsp','tsp','piece','serving','other'])}).strict();
export const foodPhotoItemSchema = z.object({name:z.string().trim().min(1).max(120),estimated_portion:foodPortionSchema,estimated_calories:nutrient,protein_g:nutrient,carbs_g:nutrient,fat_g:nutrient,confidence:z.number().finite().min(0).max(1)}).strict();
export const foodPhotoResultSchema = z.object({items:z.array(foodPhotoItemSchema).min(1).max(20),meal_totals:z.object({calories:z.number().finite().min(0).max(200000),protein_g:z.number().finite().min(0).max(200000),carbs_g:z.number().finite().min(0).max(200000),fat_g:z.number().finite().min(0).max(200000)}).strict(),uncertainties:z.array(z.string().trim().min(1).max(300)).min(1).max(10)}).strict().superRefine((v,ctx)=>{
 for(const key of ['calories','protein_g','carbs_g','fat_g'] as const){const sum=v.items.reduce((n,i)=>n+(key==='calories'?i.estimated_calories:i[key]),0);if(Math.abs(sum-v.meal_totals[key])>1)ctx.addIssue({code:'custom',message:'Meal totals must match item estimates.',path:['meal_totals',key]});}
});
export const foodPhotoReviewSchema = z.object({items:z.array(foodPhotoItemSchema).min(1,'Keep at least one item.').max(20),meal_type:z.enum(['breakfast','lunch','dinner','snack']),logged_at:compatibleOffsetTimestamp.refine(s=>{const t=Date.parse(s);return t<=Date.now()+300000&&t>=Date.now()-365*86400000;},'Choose a time within the past year, not in the future.'),notes:z.string().max(500)}).strict();
