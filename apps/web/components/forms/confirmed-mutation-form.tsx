'use client';

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { buttonStyles } from '../ui/button';
import type { MutationResult } from '../../lib/mutation-feedback';
type Props = {
  action: (data: FormData) => Promise<MutationResult>;
  fallbackAction: (data: FormData) => Promise<void>;
  recoveryHref: string;
  label: ReactNode;
  pendingLabel: string;
  className?: string;
  size?: 'sm' | 'md' | 'lg';
  children: ReactNode;
  footer?: ReactNode;
};

/**
 * Do not infer a failed write from a slow response. Keep the form locked until
 * the result is known, and offer a read-only reload if confirmation is lost.
 * A full navigation after success also refreshes the authenticated page and
 * its dashboard dependencies, without a same-route RSC redirect.
 */
export function ConfirmedMutationForm({ action, fallbackAction, recoveryHref, label, pendingLabel, className, size = 'lg', children, footer }: Props) {
  const locked = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const mounted = useRef(true);
  const [state, setState] = useState<'idle' | 'pending' | 'unknown' | 'saved'>('idle');
  const [error, setError] = useState('');
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; clearTimeout(timer.current); };
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked.current) return;
    locked.current = true;
    const data = new FormData(event.currentTarget);
    setError('');
    setSlow(false);
    setState('pending');
    timer.current = setTimeout(() => {
      if (mounted.current) setSlow(true);
    }, 10000);
    try {
      const result = await action(data);
      if (!mounted.current) return;
      if (!result.ok) {
        clearTimeout(timer.current);
        setSlow(false);
        setError(result.message);
        if (result.uncertain) {
          setState('unknown');
          return;
        }
        locked.current = false;
        setState('idle');
        return;
      }
      setState('saved');
      window.location.replace(result.href);
    } catch {
      if (!mounted.current) return;
      clearTimeout(timer.current);
      setState('unknown');
    }
  }

  const pending = state !== 'idle';
  return (
    <form action={fallbackAction} onSubmit={submit} className={className} aria-busy={pending}>
      {children}
      <button className={buttonStyles({ size })} type="submit" disabled={pending} aria-disabled={pending} aria-live="polite">
        {state === 'saved' ? 'Saved. Refreshing…' : state === 'unknown' ? 'Confirmation unavailable' : pending ? pendingLabel : label}
      </button>
      {footer}
      {error && <p role="alert" className="col-span-full text-sm text-muted-foreground">{error}</p>}
      {(slow || state === 'unknown') && <p role="status" className="col-span-full text-sm text-muted-foreground">
        {state === 'saved' ? 'Saved. If the page does not refresh, ' : 'Confirmation is taking longer than expected. Do not submit again. '}
        <a className="font-semibold underline text-primary" href={recoveryHref}>Check saved entries</a>.
      </p>}
    </form>
  );
}
