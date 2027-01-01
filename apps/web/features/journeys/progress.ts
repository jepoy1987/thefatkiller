import 'server-only';
import type { WebSupabaseClient } from '../../lib/data/client';
import { getJourney } from './catalog';

export type ReviewedStep = { phase: string; step: number };
export async function getReviewedSteps(supabase: WebSupabaseClient, userId: string): Promise<ReviewedStep[]> {
  const { data, error } = await supabase.from('member_journey_progress').select('phase,step').eq('user_id', userId).limit(12);
  if (error) throw new Error('Journey review status could not be loaded.');
  return (data ?? []).filter((row: ReviewedStep) => !!getJourney(row.phase) && Number.isInteger(row.step) && row.step >= 1 && row.step <= 4);
}
