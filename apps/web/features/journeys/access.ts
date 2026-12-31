import 'server-only';
import { hasFeature } from '@tfk/access';
import { notFound, redirect } from 'next/navigation';
import { createClient } from '../../lib/data/client';
import { requireUser } from '../../lib/data/session';
import { getCurrentEntitlements } from '../../lib/data/entitlements';
import { getProfile } from '../../lib/data/profile';
import { curriculumPreviewEnabled } from './preview';

export async function requireCurriculumAccess() {
  if (!curriculumPreviewEnabled(process.env)) notFound();
  const supabase = await createClient();
  const user = await requireUser(supabase);
  const entitlements = await getCurrentEntitlements(supabase);
  const profile = await getProfile(supabase, user.id);
  if (!profile.onboarding_completed) redirect('/onboarding');
  // Existing paid training entitlement; no new role or subscription grant.
  return { allowed: hasFeature(entitlements, 'workouts'), supabase, user };
}
