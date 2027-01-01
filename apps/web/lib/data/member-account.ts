import 'server-only';
import { notFound, redirect } from 'next/navigation';
import { createClient } from '../supabase/server';
import { localSafetyFoundationEnabled } from '../../features/safety/foundation';

// Account-only adapter: intentionally does not import the quarantined data
// client, service credentials or any legacy data/entitlement helper.
export async function requireLocalMember() {
  if (!localSafetyFoundationEnabled(process.env)) notFound();
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) redirect('/login');
  return { supabase, user: data.user };
}
