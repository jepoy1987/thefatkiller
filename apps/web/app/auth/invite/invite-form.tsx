'use client';

import Link from 'next/link';
import { useActionState, useEffect, useRef, useState } from 'react';
import { SubmitButton } from '../../../components/forms/submit-button';
import { Alert } from '../../../components/ui/alert';
import { FormField, Input } from '../../../components/ui/form';
import { readInvitationFragment, type InvitationState } from '../../../features/auth/invitation';
import { acceptInvitation } from '../../../server/actions/invitation';

const initial: InvitationState = { kind: 'idle', message: '' };

export function InviteForm() {
  const initialized = useRef(false);
  const [ready, setReady] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [state, formAction] = useActionState(acceptInvitation, initial);

  useEffect(() => {
    // StrictMode may run the effect twice. Read once, then remove the credential
    // from the address bar and history; keep it in memory only.
    if (initialized.current) return;
    initialized.current = true;
    const candidate = readInvitationFragment(window.location.hash);
    if (window.location.hash || window.location.search) window.history.replaceState(window.history.state, '', window.location.pathname);
    setToken(candidate);
    setReady(true);
  }, []);

  const terminal = state.kind === 'invalid' || state.kind === 'recovery';
  useEffect(() => {
    if (terminal) setToken(null);
  }, [terminal]);

  if (!ready) return <><p role="status" className="text-sm text-muted-foreground">Checking your invitation…</p><noscript>Enable JavaScript to accept your invitation securely.</noscript></>;

  if (!token || terminal) return <div className="grid gap-4">
    <Alert variant="error">{terminal ? state.message : 'Open a current invitation email to set up your account.'}</Alert>
    <Link href="/forgot-password" className="font-bold text-primary hover:underline">Use password recovery</Link>
  </div>;

  return <form action={formAction} className="grid gap-5">
    <input type="hidden" name="token_hash" value={token} />
    {state.kind === 'retry' ? <Alert variant="error">{state.message}</Alert> : null}
    <FormField id="invite-password" label="Create password" hint="Use 12+ characters with upper/lowercase letters, a number, and a symbol.">
      <Input id="invite-password" name="password" required minLength={12} type="password" autoComplete="new-password" />
    </FormField>
    <FormField id="invite-confirm-password" label="Confirm password">
      <Input id="invite-confirm-password" name="confirm_password" required minLength={12} type="password" autoComplete="new-password" />
    </FormField>
    <SubmitButton className="w-full" pendingLabel="Setting up…">Accept invitation</SubmitButton>
  </form>;
}
