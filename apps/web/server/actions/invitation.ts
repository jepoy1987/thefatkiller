'use server';

import { createClient } from '@supabase/supabase-js';
import { resetPasswordSchema } from '@tfk/validation';
import { redirect } from 'next/navigation';
import { isInvitationToken, type InvitationState } from '../../features/auth/invitation';
import { observedSupabaseFetch } from '../observability';

const INVALID_INVITATION = 'This invitation is invalid, expired or already used. Ask for a new invitation or use password recovery.';
const RECOVERY_REQUIRED = 'Password setup could not be completed. Use password recovery to set your password securely.';

export async function acceptInvitation(_previous: InvitationState, form: FormData): Promise<InvitationState> {
  const tokens = form.getAll('token_hash');
  const token = tokens[0];
  if (tokens.length !== 1 || !isInvitationToken(token)) return { kind: 'invalid', message: INVALID_INVITATION };

  // Validate before consuming the single-use invitation. Preserve the password
  // exactly as entered and use the same policy as registration and recovery.
  const password = resetPasswordSchema.safeParse({
    password: form.get('password'),
    confirm_password: form.get('confirm_password'),
  });
  if (!password.success) return { kind: 'retry', message: password.error.issues[0]?.message ?? 'Choose a valid password and confirm it.' };

  // Use only an isolated, non-persistent Auth client. Never import the current
  // browser session or attach the invitation's temporary session to cookies.
  // The customer must perform a normal password sign-in after setup.
  let client: ReturnType<typeof createClient> | undefined;
  let hasSession = false;
  try {
    client = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: { fetch: observedSupabaseFetch },
    });
    const { data, error } = await client.auth.verifyOtp({ token_hash: token, type: 'invite' });
    hasSession = Boolean(data?.session);
    if (error || !data?.session || !data.user) return { kind: 'invalid', message: INVALID_INVITATION };

    // Verify the provider session remotely before changing the password. The
    // token determines the account; no email, user ID or role is accepted.
    const { data: { user }, error: userError } = await client.auth.getUser();
    if (userError || !user || user.id !== data.user.id || data.session.user.id !== user.id) {
      return { kind: 'recovery', message: RECOVERY_REQUIRED };
    }
    const { error: updateError } = await client.auth.updateUser({ password: password.data.password });
    if (updateError) return { kind: 'recovery', message: RECOVERY_REQUIRED };
  } catch {
    // A connection failure may occur after the one-time token was consumed.
    return { kind: 'recovery', message: RECOVERY_REQUIRED };
  } finally {
    // Only revoke this temporary Auth session. No browser session was written.
    if (hasSession && client) {
      try { await client.auth.signOut({ scope: 'local' }); } catch { /* No credentials are returned or persisted. */ }
    }
  }

  redirect('/login?message=Password%20created.%20Please%20sign%20in.');
}
