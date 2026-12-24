'use server';

import type { Database } from '@tfk/types';
type Json = Database['public']['Functions']['replay_safe_mutation']['Args']['p_input'];
import { calculateFoodSnapshot, zonedDateTimeToIso } from '@tfk/api';
import type { Food, FoodLog } from '@tfk/types';
import { foodLogSchema, foodSchema, quickAddSchema, savedMealDetailsSchema, savedMealSchema, updateFoodLogSchema, waterLogSchema, waterToMilliliters } from '@tfk/validation';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { createClient } from '../../lib/data/client';
import { requireUser } from '../../lib/data/session';
import { formValue } from './form';
import { confirmedMutation, rejectedMutation, uncertainMutation, mutationWriteFailure, type MutationResult } from '../../lib/mutation-feedback';

const pathFor=(data:FormData)=>`/nutrition?date=${encodeURIComponent(formValue(data,'date'))}`;
const finish=(data:FormData,message:string)=>{revalidatePath('/nutrition');revalidatePath('/dashboard');redirect(`${pathFor(data)}&message=${encodeURIComponent(message)}`);};
const fail=(data:FormData,message:string):never=>redirect(`${pathFor(data)}&error=${encodeURIComponent(message)}`);
const success=(data:FormData,message:string):MutationResult=>confirmedMutation(`${pathFor(data)}&message=${encodeURIComponent(message)}`);
const complete=(data:FormData,result:MutationResult):never=>{if(!result.ok)return fail(data,result.message);revalidatePath('/nutrition');revalidatePath('/dashboard');redirect(result.href);};
const loggedAt=(data:FormData,value:string)=>zonedDateTimeToIso(value,formValue(data,'timezone')||'UTC');

async function replay(data: FormData, operation: string, input: Json) {
 const client = await createClient(); await requireUser(client);
 return client.rpc('replay_safe_mutation', { p_key: formValue(data, 'request_key'), p_operation: operation, p_input: input });
}

export async function confirmCreateFood(data:FormData):Promise<MutationResult>{const parsed=foodSchema.safeParse(Object.fromEntries(['name','brand','serving_size','serving_unit','calories','protein_g','carbs_g','fat_g','fiber_g'].map((key)=>[key,formValue(data,key)])));if(!parsed.success)return rejectedMutation(parsed.error.issues[0]?.message??'Invalid food.');const supabase=(await createClient());const user=await requireUser(supabase);const input=parsed.data!;const {error}=await supabase.from('foods').insert({owner_user_id:user.id,source:'manual',...input,brand:input.brand||null,fiber_g:input.fiber_g===''?null:input.fiber_g});if(error)return mutationWriteFailure(error,'Food could not be saved.');return success(data,'Food saved.');}
export async function createFood(data:FormData){complete(data,await confirmCreateFood(data));}
export async function confirmLogFood(data:FormData):Promise<MutationResult>{const parsed=foodLogSchema.safeParse({food_id:formValue(data,'food_id'),meal_type:formValue(data,'meal_type'),servings:formValue(data,'servings'),logged_at:formValue(data,'logged_at'),notes:formValue(data,'notes')});if(!parsed.success)return rejectedMutation(parsed.error.issues[0]?.message??'Invalid food log.');const supabase=(await createClient());await requireUser(supabase);const input=parsed.data!;const {data:food,error}=await supabase.from('foods').select('*').eq('id',input.food_id).single();if(error||!food)return rejectedMutation('Food was not found.');const f=food as Food;const totals=calculateFoodSnapshot(f,input.servings);const result=await replay(data,'food_log',{food_id:f.id,meal_type:input.meal_type,food_name_snapshot:f.name,brand_snapshot:f.brand,servings:input.servings,serving_size_snapshot:f.serving_size,serving_unit_snapshot:f.serving_unit,...totals,logged_at:loggedAt(data,input.logged_at),notes:input.notes||null});if(result.error)return mutationWriteFailure(result.error,'Food could not be logged.');return success(data,'Food logged.');}
export async function logFood(data:FormData){complete(data,await confirmLogFood(data));}
export async function confirmQuickAddFood(data:FormData):Promise<MutationResult>{const parsed=quickAddSchema.safeParse({name:formValue(data,'name'),meal_type:formValue(data,'meal_type'),calories:formValue(data,'calories'),protein_g:formValue(data,'protein_g')||0,carbs_g:formValue(data,'carbs_g')||0,fat_g:formValue(data,'fat_g')||0,logged_at:formValue(data,'logged_at'),notes:formValue(data,'notes')});if(!parsed.success)return rejectedMutation(parsed.error.issues[0]?.message??'Invalid quick add.');const supabase=(await createClient());await requireUser(supabase);const input=parsed.data!;const {error}=await replay(data,'food_log',{food_id:null,meal_type:input.meal_type,food_name_snapshot:input.name,servings:1,serving_size_snapshot:1,serving_unit_snapshot:'serving',calories:input.calories,protein_g:input.protein_g,carbs_g:input.carbs_g,fat_g:input.fat_g,logged_at:loggedAt(data,input.logged_at),notes:input.notes||null});if(error)return mutationWriteFailure(error,'Quick entry could not be logged.');return success(data,'Food logged.');}
export async function quickAddFood(data:FormData){complete(data,await confirmQuickAddFood(data));}
export async function confirmUpdateFoodLog(data:FormData):Promise<MutationResult>{const parsed=updateFoodLogSchema.safeParse({id:formValue(data,'id'),meal_type:formValue(data,'meal_type'),servings:formValue(data,'servings'),logged_at:formValue(data,'logged_at'),notes:formValue(data,'notes')});if(!parsed.success)return rejectedMutation(parsed.error.issues[0]?.message??'Invalid update.');const supabase=(await createClient());await requireUser(supabase);const input=parsed.data!;const {data:row,error}=await supabase.from('food_logs').select('*').eq('id',input.id).single();if(error||!row)return rejectedMutation('Food log was not found.');const log=row as FoodLog;const ratio=input.servings/log.servings;const {error:updateError}=await supabase.from('food_logs').update({meal_type:input.meal_type,servings:input.servings,calories:Number((log.calories*ratio).toFixed(2)),protein_g:Number((log.protein_g*ratio).toFixed(2)),carbs_g:Number((log.carbs_g*ratio).toFixed(2)),fat_g:Number((log.fat_g*ratio).toFixed(2)),fiber_g:log.fiber_g===null?null:Number((log.fiber_g*ratio).toFixed(2)),logged_at:loggedAt(data,input.logged_at),notes:input.notes||null}).eq('id',input.id);if(updateError)return mutationWriteFailure(updateError,'Food log could not be updated.');return success(data,'Food updated.');}
export async function updateFoodLog(data:FormData){complete(data,await confirmUpdateFoodLog(data));}
export async function deleteFoodLog(data:FormData){const supabase=(await createClient());await requireUser(supabase);const {error}=await supabase.from('food_logs').delete().eq('id',formValue(data,'id'));if(error)fail(data,'Food log could not be deleted.');finish(data,'Food deleted.');}
export async function toggleFavoriteFood(data:FormData){const supabase=(await createClient());await requireUser(supabase);const {error}=await supabase.from('foods').update({is_favorite:formValue(data,'favorite')!=='true'}).eq('id',formValue(data,'id'));if(error)fail(data,'Favorite could not be updated.');finish(data,'Favorite updated.');}
export async function confirmCreateSavedMeal(data:FormData):Promise<MutationResult>{const parsed=savedMealSchema.safeParse({name:formValue(data,'name'),description:formValue(data,'description'),food_ids:data.getAll('food_ids').map(String)});if(!parsed.success)return rejectedMutation(parsed.error.issues[0]?.message??'Invalid meal.');const supabase=(await createClient());const user=await requireUser(supabase);const input=parsed.data!;const {data:foods,error:foodError}=await supabase.from('foods').select('*').in('id',input.food_ids);if(foodError||!foods||foods.length!==input.food_ids.length)return rejectedMutation('One or more foods could not be loaded.');const {data:meal,error}=await supabase.from('saved_meals').insert({user_id:user.id,name:input.name,description:input.description||null}).select('id').single();if(error||!meal)return mutationWriteFailure(error,'Meal could not be saved.');const mealId=meal!.id;const items=(foods as Food[]).map((food,index)=>({saved_meal_id:mealId,food_id:food.id,food_name_snapshot:food.name,servings:1,serving_size_snapshot:food.serving_size,serving_unit_snapshot:food.serving_unit,calories:food.calories,protein_g:food.protein_g,carbs_g:food.carbs_g,fat_g:food.fat_g,position:index}));const inserted=await supabase.from('saved_meal_items').insert(items);if(inserted.error){const cleanup=await supabase.from('saved_meals').delete().eq('id',mealId);if(cleanup.error)return uncertainMutation();return mutationWriteFailure(inserted.error,'Meal items could not be saved.');}return success(data,'Meal saved.');}
export async function createSavedMeal(data:FormData){complete(data,await confirmCreateSavedMeal(data));}
export async function confirmLogSavedMeal(data:FormData):Promise<MutationResult>{const supabase=(await createClient());await requireUser(supabase);const {error}=await replay(data,'saved_meal',{id:formValue(data,'id'),meal_type:formValue(data,'meal_type'),logged_at:loggedAt(data,formValue(data,'logged_at'))});if(error)return mutationWriteFailure(error,'Meal could not be logged.');return success(data,'Meal logged.');}
export async function logSavedMeal(data:FormData){complete(data,await confirmLogSavedMeal(data));}
export async function confirmUpdateSavedMeal(data:FormData):Promise<MutationResult>{const parsed=savedMealDetailsSchema.safeParse({id:formValue(data,'id'),name:formValue(data,'name'),description:formValue(data,'description')});if(!parsed.success)return rejectedMutation(parsed.error.issues[0]?.message??'Invalid meal.');const supabase=(await createClient());await requireUser(supabase);const input=parsed.data!;const {error}=await supabase.from('saved_meals').update({name:input.name,description:input.description||null}).eq('id',input.id);if(error)return mutationWriteFailure(error,'Meal could not be updated.');return success(data,'Meal updated.');}
export async function updateSavedMeal(data:FormData){complete(data,await confirmUpdateSavedMeal(data));}
export async function deleteSavedMeal(data:FormData){const supabase=(await createClient());await requireUser(supabase);const {error}=await supabase.from('saved_meals').delete().eq('id',formValue(data,'id'));if(error)fail(data,'Meal could not be deleted.');finish(data,'Meal deleted.');}
// Return a confirmed write result without streaming a same-route redirect.
export async function confirmWater(data:FormData){
 const parsed=waterLogSchema.safeParse({amount:formValue(data,'amount'),unit_system:formValue(data,'unit_system'),logged_at:formValue(data,'logged_at')});
 if(!parsed.success)return {ok:false as const,message:parsed.error.issues[0]?.message??'Invalid water amount.'};
 const supabase=await createClient();await requireUser(supabase);
 const input=parsed.data;
 const {error}=await replay(data,'water_log',{amount_ml:waterToMilliliters(input.amount,input.unit_system),logged_at:loggedAt(data,input.logged_at)});
 if(error)return {ok:false as const,message:'Water could not be added.'};
 return {ok:true as const,href:`${pathFor(data)}&message=${encodeURIComponent('Water added.')}`};
}
export async function logWater(data:FormData){
 const result=await confirmWater(data);
 if(!result.ok)fail(data,result.message);
 finish(data,'Water added.');
}
export async function deleteWaterLog(data:FormData){const supabase=(await createClient());await requireUser(supabase);const {error}=await supabase.from('water_logs').delete().eq('id',formValue(data,'id'));if(error)fail(data,'Water could not be deleted.');finish(data,'Water deleted.');}
