'use server';

import { notFound, redirect } from 'next/navigation';
import { createClient } from '../../lib/supabase/server';
import { localSafetyFoundationEnabled } from '../../features/safety/foundation';
import { validFeature } from '../../features/safety/optional-consent';

async function choose(form: FormData, grant: boolean) {
  if (!localSafetyFoundationEnabled(process.env)) notFound();
  const client = await createClient();
  const { data, error } = await client.auth.getUser();
  if (error || !data.user) redirect('/login');
  const feature = form.get('feature');
  if (!validFeature(feature) || (grant && form.get('agree') !== 'yes')) redirect('/safety/setup?error=1');
  const { error: choiceError } = await client.rpc('tfk_optional_feature_choice', {
    p_feature: feature, p_document: grant ? form.get('document') : null,
    p_generation: grant ? form.get('generation') : null, p_digest: grant ? form.get('digest') : null, p_grant: grant,
  });
  redirect(choiceError ? '/safety/setup?error=1' : '/safety/setup');
}
export async function grantOptionalConsent(form: FormData) { await choose(form, true); }
export async function withdrawOptionalConsent(form: FormData) { await choose(form, false); }
