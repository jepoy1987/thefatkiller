export type UnitSystem = 'metric' | 'imperial';
export type AppRole = 'user' | 'coach' | 'admin';
export type PlanCode = 'free' | 'premium' | 'coach';
export type SubscriptionStatus = 'active' | 'trialing' | 'past_due' | 'canceled' | 'expired' | 'incomplete';
export type BillingProvider = 'internal' | 'stripe' | 'apple' | 'google' | 'manual';
export type FeatureCode = 'progress_tracking' | 'nutrition_tracking' | 'water_tracking' | 'habits' | 'daily_check_ins' | 'weekly_check_ins' | 'tfk_score' | 'progress_photos' | 'advanced_reports' | 'coach_access' | 'ai_food_photo' | 'ai_insights' | 'glp1_journal' | 'workouts';
export type EntitlementLimits = Record<string, number | string | boolean | null>;
export type GoalType = 'lose_weight' | 'maintain_weight' | 'gain_weight';
export type ActivityLevel = 'sedentary' | 'lightly_active' | 'moderately_active' | 'very_active' | 'extra_active';
export type ProgressSource = 'manual' | 'import' | 'apple_health' | 'health_connect' | 'coach';
export type MeasurementType = 'waist' | 'hips' | 'chest' | 'neck' | 'left_arm' | 'right_arm' | 'left_thigh' | 'right_thigh' | 'body_fat';
export type ProgressPhotoType = 'front' | 'side' | 'back' | 'other';
export type MilestoneType = 'first_weight' | 'five_weights' | 'goal_reached';
export type FoodSource = 'manual' | 'system' | 'provider' | 'barcode';
export type MealType = 'breakfast' | 'lunch' | 'dinner' | 'snack';
export type ServingUnit = 'g' | 'ml' | 'oz' | 'cup' | 'tbsp' | 'tsp' | 'piece' | 'serving' | 'other';
export type GLP1Medication = 'semaglutide' | 'tirzepatide' | 'liraglutide' | 'other';
export type GLP1Schedule = 'daily' | 'weekly' | 'other';
export type GLP1DoseEventType = 'taken' | 'missed' | 'skipped';
export type GLP1DoseUnit = 'mg' | 'mcg' | 'units' | 'other';
export type GLP1InjectionSite = 'abdomen' | 'thigh' | 'upper_arm' | 'other' | 'not_applicable';
export type GLP1SymptomIntensity = 1 | 2 | 3 | 4 | 5;
export type CoachRelationshipStatus = 'invited' | 'active' | 'paused' | 'ended';
export type CoachGoalCategory = 'nutrition' | 'hydration' | 'movement' | 'sleep' | 'mindset' | 'progress' | 'accountability' | 'custom';
export type CoachGoalStatus = 'active' | 'completed' | 'archived';
export type CoachGoalPriority = 'low' | 'normal' | 'high';
export type CoachClientRelationship = { id:string; coach_user_id:string; client_user_id:string; status:CoachRelationshipStatus; started_at:string|null; ended_at:string|null; created_at:string; updated_at:string };
export type CoachingPrivacySettings = { confirmed_at:string|null; confirmed_relationship_id:string|null; user_id:string; share_progress:boolean; share_nutrition:boolean; share_accountability:boolean; share_glp1_summary:boolean; share_glp1_details:boolean; updated_at:string };
export type CoachGoal = { id:string; coach_user_id:string; client_user_id:string; relationship_id:string; title:string; description:string|null; category:CoachGoalCategory; target_date:string|null; status:CoachGoalStatus; priority:CoachGoalPriority; client_visible:boolean; created_at:string; updated_at:string; completed_at:string|null };
export type CoachNote = { id:string; coach_user_id:string; client_user_id:string; relationship_id:string; note:string; client_visible:boolean; created_at:string; updated_at:string };
export type CoachClientSummary = { today:string; availability:{progress:boolean;nutrition:boolean;accountability:boolean}; score_input:ScoreInput|null; client_id:string; display_name:string; unit_system:UnitSystem; timezone:string; goal:{goal_type:GoalType;starting_weight:number;goal_weight:number}|null; progress:{latest_weight:number|null;last_weigh_in:string|null;change_7d:number|null;change_30d:number|null}|null; nutrition:{logged_days_7d:number;protein_days_7d:number;water_days_7d:number}|null; accountability:{habit_completion_pct:number;habit_opportunities:number;check_in_days_7d:number;last_check_in:string|null}|null; glp1_summary:{active_medication:GLP1Medication|null;last_journal_entry:string|null;recent_symptom_log_exists:boolean}|null };
export type CoachDashboardData = { clients: CoachClientSummary[] };

export type Profile = {
  id: string;
  first_name: string | null;
  last_name: string | null;
  display_name: string | null;
  avatar_url: string | null;
  date_of_birth: string | null;
  sex: string | null;
  timezone: string;
  locale: string;
  unit_system: UnitSystem;
  onboarding_completed: boolean;
  created_at: string;
  updated_at: string;
};

export type UserRole = { user_id: string; role: AppRole; created_at: string; updated_at: string };
export type Plan = { id: string; code: PlanCode; name: string; description: string | null; is_active: boolean; sort_order: number; created_at: string; updated_at: string };
export type Feature = { id: string; code: FeatureCode; name: string; description: string | null; created_at: string };
export type PlanEntitlement = { id: string; plan_id: string; feature_id: string; enabled: boolean; limits: EntitlementLimits; created_at: string };
export type UserSubscription = { id: string; user_id: string; plan_id: string; status: SubscriptionStatus; provider: BillingProvider; provider_customer_id: string | null; provider_subscription_id: string | null; current_period_start: string | null; current_period_end: string | null; cancel_at_period_end: boolean; trial_ends_at: string | null; created_at: string; updated_at: string };
export type EntitlementSet = { plan: { code: PlanCode; name: string }; subscriptionStatus: SubscriptionStatus | null; provider: BillingProvider | null; features: FeatureCode[]; limits: Partial<Record<FeatureCode, EntitlementLimits>>; currentPeriodStart: string | null; currentPeriodEnd: string | null; cancelAtPeriodEnd: boolean; trialEndsAt: string | null; isInternalTest: boolean };
export type UserGoal = {
  id: string; user_id: string; goal_type: GoalType;
  starting_weight: number; goal_weight: number; height: number;
  activity_level: ActivityLevel; daily_calorie_target: number;
  daily_protein_target: number; daily_carbs_target: number; daily_fat_target: number;
  daily_water_target: number; daily_step_target: number; is_active: boolean;
  created_at: string; updated_at: string;
};
export type WeightEntry = { id: string; user_id: string; weight_kg: number; recorded_at: string; source: ProgressSource; notes: string | null; created_at: string; updated_at: string };
export type BodyMeasurement = { id: string; user_id: string; measurement_type: MeasurementType; value: number; recorded_at: string; notes: string | null; created_at: string; updated_at: string };
export type ProgressPhoto = { id: string; user_id: string; storage_path: string; photo_type: ProgressPhotoType; recorded_at: string; weight_kg: number | null; notes: string | null; created_at: string; signed_url?: string };
export type Milestone = { id: string; user_id: string; milestone_type: MilestoneType; achieved_at: string; created_at: string };
export type ProgressSummary = { current: number; starting: number; goal: number; change: number; remaining: number; percent: number; weeklyRate: number | null; trend: 'up' | 'down' | 'steady'; unit: string };
export type Food = { id: string; owner_user_id: string | null; name: string; brand: string | null; source: FoodSource; external_id: string | null; serving_size: number; serving_unit: ServingUnit; calories: number; protein_g: number; carbs_g: number; fat_g: number; fiber_g: number | null; sugar_g: number | null; sodium_mg: number | null; is_favorite: boolean; created_at: string; updated_at: string };
export type FoodLog = { id: string; user_id: string; food_id: string | null; meal_type: MealType; food_name_snapshot: string; brand_snapshot: string | null; servings: number; serving_size_snapshot: number; serving_unit_snapshot: string; calories: number; protein_g: number; carbs_g: number; fat_g: number; fiber_g: number | null; logged_at: string; notes: string | null; created_at: string; updated_at: string };
export type SavedMeal = { id: string; user_id: string; name: string; description: string | null; created_at: string; updated_at: string; items?: SavedMealItem[] };
export type SavedMealItem = { id: string; saved_meal_id: string; food_id: string | null; food_name_snapshot: string; servings: number; serving_size_snapshot: number; serving_unit_snapshot: string; calories: number; protein_g: number; carbs_g: number; fat_g: number; position: number; created_at: string };
export type WaterLog = { id: string; user_id: string; amount_ml: number; logged_at: string; created_at: string; updated_at: string };
export type NutrientTotals = { calories: number; protein_g: number; carbs_g: number; fat_g: number; water_ml: number };
export type DailyNutritionSummary = NutrientTotals & { date: string; targets: NutrientTotals; meals: Record<MealType, NutrientTotals> };
export type HabitCategory = 'nutrition' | 'hydration' | 'movement' | 'sleep' | 'mindset' | 'medication' | 'custom';
export type HabitFrequency = 'daily' | 'weekly';
export type Habit = { id: string; user_id: string; name: string; description: string | null; category: HabitCategory; frequency: HabitFrequency; target_per_period: number; is_active: boolean; sort_order: number; created_at: string; updated_at: string };
export type HabitCompletion = { id: string; habit_id: string; user_id: string; completed_on: string; value: number | null; notes: string | null; created_at: string };
export type DailyCheckIn = { id: string; user_id: string; check_in_date: string; mood: number | null; energy: number | null; hunger: number | null; sleep_quality: number | null; stress: number | null; notes: string | null; win_of_day: string | null; challenge_of_day: string | null; created_at: string; updated_at: string };
export type WeeklyCheckIn = { id: string; user_id: string; week_start: string; overall_rating: number | null; nutrition_rating: number | null; movement_rating: number | null; sleep_rating: number | null; biggest_win: string | null; biggest_challenge: string | null; focus_next_week: string | null; notes: string | null; created_at: string; updated_at: string };
export type HabitStreak = { habit_id: string; current: number; longest: number; completion_rate: number };
export type TFKScoreBreakdown = { nutrition: number; hydration: number; habits: number; checkIns: number; progress: number };
export type TFKScore = { overall: number; label: 'Excellent' | 'Strong' | 'Building' | 'Inconsistent' | 'Needs attention'; breakdown: TFKScoreBreakdown; windowDays: number };
export type AccountabilitySummary = { today: string; weekStart: string; activeHabits: number; completedHabits: number; dailyCheckInComplete: boolean; streaks: HabitStreak[]; score: TFKScore };
export type GLP1MedicationProfile = { id: string; user_id: string; medication_name: GLP1Medication; custom_medication_name: string | null; is_active: boolean; started_on: string | null; prescribed_schedule: GLP1Schedule | null; usual_day_of_week: number | null; usual_time: string | null; notes: string | null; created_at: string; updated_at: string };
export type GLP1DoseLog = { id: string; user_id: string; medication_profile_id: string; event_type: GLP1DoseEventType; dose_amount: number | null; dose_unit: GLP1DoseUnit | null; taken_at: string; injection_site: GLP1InjectionSite | null; notes: string | null; created_at: string; updated_at: string };
export type GLP1SymptomLog = { id: string; user_id: string; medication_profile_id: string | null; dose_log_id: string | null; logged_at: string; appetite: GLP1SymptomIntensity | null; hunger: GLP1SymptomIntensity | null; nausea: GLP1SymptomIntensity | null; constipation: GLP1SymptomIntensity | null; diarrhea: GLP1SymptomIntensity | null; reflux: GLP1SymptomIntensity | null; fatigue: GLP1SymptomIntensity | null; headache: GLP1SymptomIntensity | null; abdominal_discomfort: GLP1SymptomIntensity | null; other_symptoms: string | null; notes: string | null; created_at: string; updated_at: string };

export type DashboardTarget = {
  key: 'calories' | 'protein' | 'carbs' | 'fat' | 'water' | 'steps';
  label: string;
  current: number;
  target: number;
  unit: string | null;
};

export type TodayDashboardData = {
  profile: Profile;
  goal: UserGoal;
  welcomeName: string;
  targets: DashboardTarget[];
  weightGoal: {
    starting: number;
    current: number;
    target: number;
    unit: string;
  };
  nextActions: string[];
  accountability?: AccountabilitySummary;
};
export type { Database } from './database';

export type AuthUser = {
  id: string;
  email: string | null;
  created_at: string;
};

export type DailyScoreSignal = { date: string; calories: number; calorieTarget: number; protein: number; proteinTarget: number; water: number; waterTarget: number; habitCompleted: number; habitAvailable: number; checkedIn: boolean; logged?: boolean };
export type ScoreInput = { days: DailyScoreSignal[]; progressLogged: boolean; windowDays?: number };
export type * from './training';
export type * from './insights';

export type * from './reports';
export type { Notification, NotificationType, ReminderPreferences, ReminderCategory, ReminderEvaluationResult, DueReminder, NotificationChannel } from './notifications';

export * from './food-photo';
