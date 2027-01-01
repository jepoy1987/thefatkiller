'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireCurriculumAccess } from '../../features/journeys/access';

const schema = z.object({ phase: z.enum(['lose', 'transition', 'thrive']), step: z.number().int().min(1).max(4), reviewed: z.boolean() }).strict();
type State = { error?: string; message?: string };

export async function setJourneyReviewed(_: State, form: FormData): Promise<State> {
  const { allowed, supabase, user } = await requireCurriculumAccess();
  if (!allowed) return { error: 'This library is not included in your current access.' };
  let raw: unknown;
  try { raw = JSON.parse(String(form.get('payload') ?? '')); } catch { return { error: 'Invalid lesson.' }; }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) return { error: 'Invalid lesson.' };
  const { phase, step, reviewed } = parsed.data;
  // Idempotent mark/undo rather than a toggle. RLS independently requires
  // ownership and paid entitlement; identity never comes from the form.
  const { error } = reviewed
    ? await supabase.from('member_journey_progress').insert({ user_id: user.id, phase, step })
    : await supabase.from('member_journey_progress').delete().eq('user_id', user.id).eq('phase', phase).eq('step', step);
  if (error && !(reviewed && error.code === '23505')) return { error: 'Review status could not be confirmed. Reload before trying again.' };
  revalidatePath('/journeys');
  revalidatePath(`/journeys/${phase}`);
  return { message: reviewed ? 'Marked reviewed.' : 'Review mark removed.' };
}
