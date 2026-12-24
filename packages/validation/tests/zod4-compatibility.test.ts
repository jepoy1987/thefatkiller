import assert from 'node:assert/strict';
import test from 'node:test';
import {
  coachGoalSchema, entitlementLimitsSchema, foodLogSchema, loginSchema,
  resetPasswordSchema, workoutTemplateSchema, workoutAssignmentSchema,
} from '../src/index.ts';

const canonical = '11111111-1111-4111-8111-111111111111';
const legacyShape = '11111111-1111-1111-1111-111111111111';

test('Zod 4 retains the prior hexadecimal UUID shape and rejects malformed identifiers', () => {
  for (const id of [canonical, legacyShape, canonical.toUpperCase()]) {
    assert.equal(foodLogSchema.safeParse({food_id:id, meal_type:'lunch', servings:'1', logged_at:'2026-12-24T04:00:00Z'}).success, true);
  }
  for (const id of ['bad-id', 'zzzzzzzz-1111-1111-1111-111111111111', canonical+'x']) {
    assert.equal(foodLogSchema.safeParse({food_id:id, meal_type:'lunch', servings:'1', logged_at:'2026-12-24T04:00:00Z'}).success, false);
  }
});

test('Entitlement limits accept arbitrary string keys and only the existing scalar value types', () => {
  const value = {max_active:3, tier:'premium', enabled:true, budget:null};
  assert.deepEqual(entitlementLimitsSchema.parse(value), value);
  for (const invalid of [-1, [], {}, undefined]) {
    assert.equal(entitlementLimitsSchema.safeParse({max_active:invalid}).success, false);
  }
});

test('Workout item bounds and strict ownership-field rejection remain in place', () => {
  const make = (count:number) => ({name:'Workout', items:Array.from({length:count}, () => ({exercise_id:canonical}))});
  assert.equal(workoutTemplateSchema.safeParse(make(30)).success, true);
  assert.equal(workoutTemplateSchema.safeParse(make(31)).success, false);
  assert.equal(workoutTemplateSchema.safeParse({...make(1), user_id:canonical}).success, false);
});

test('Coach goal visibility still defaults to false; valid caller ID is unchanged', () => {
  const parsed=coachGoalSchema.parse({client_id:canonical, title:'Weekly goal', category:'movement', priority:'normal'});
  assert.equal(parsed.client_id,canonical);
  assert.equal(parsed.client_visible,false);
});

test('Existing login and recovery password requirements remain unchanged', () => {
  assert.equal(loginSchema.safeParse({email:'member@example.com',password:'legacy'}).success,true);
  assert.equal(loginSchema.safeParse({email:'invalid',password:'legacy'}).success,false);
  assert.equal(resetPasswordSchema.safeParse({password:'short',confirm_password:'short'}).success,false);
  assert.equal(resetPasswordSchema.safeParse({password:'Long-enough1!',confirm_password:'Long-enough1!'}).success,true);
  assert.equal(resetPasswordSchema.safeParse({password:'Long-enough1!',confirm_password:'Different1!'}).success,false);
});

test('Valid legacy offset and minute-precision timestamps are preserved without rewriting values', () => {
  for (const due_at of ['2026-12-24T04:00Z', '2026-12-24T04:00:00+0800', '2026-12-24T04:00:00.123+08:00']) {
    const parsed = workoutAssignmentSchema.parse({workout_template_id:canonical, due_at});
    assert.equal(parsed.due_at, due_at);
  }
  for (const due_at of ['2026-02-30T04:00:00Z', '2026-12-24T04:00:00+99:99', 'not-a-date']) {
    assert.equal(workoutAssignmentSchema.safeParse({workout_template_id:canonical, due_at}).success, false);
  }
});
