'use server';

import { notFound, redirect } from 'next/navigation';
import { createClient } from '../../lib/supabase/server';
import { localSafetyFoundationEnabled } from '../../features/safety/foundation';

const path = '/safety/setup';
async function client() {
  if (!localSafetyFoundationEnabled(process.env)) notFound();
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) redirect('/login');
  return supabase;
}
const field = (form: FormData, key: string) => {
  const value = form.get(key);
  return typeof value === 'string' ? value : '';
};
async function mutate(name: string, args?: Record<string, unknown>) {
  const supabase = await client();
  const { error } = await supabase.rpc(name, args);
  redirect(error ? path + '?error=1' : path);
}
export async function declareTrackingAge(form: FormData) {
  const birth = field(form, 'birth');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(birth)) redirect(path + '?error=1');
  await mutate('tfk_tracking_declare_age', { p_birth: birth });
}
export async function acceptTrackingNotices(form: FormData) {
  await mutate('tfk_tracking_accept_notices', {
    p_policy: field(form, 'policyId'), p_terms: field(form, 'terms'), p_privacy: field(form, 'privacy'),
    p_accept: form.get('accept') === 'yes', p_ack: form.get('ack') === 'yes',
  });
}
export async function grantTrackingProcessing(form: FormData) {
  await mutate('tfk_tracking_processing_choice', {
    p_policy: field(form, 'policyId'), p_digest: field(form, 'processing'), p_grant: form.get('grant') === 'yes' ? true : null,
  });
}
export async function withdrawTrackingProcessing() {
  await mutate('tfk_tracking_processing_choice', { p_policy: null, p_digest: null, p_grant: false });
}
export async function completeTrackingSetup() {
  const supabase = await client();
  const { error } = await supabase.rpc('tfk_tracking_complete_setup');
  redirect(error ? path + '?error=1' : '/member');
}
export async function recordTrackingCheckIn() { await mutate('tfk_tracking_record_check_in'); }
