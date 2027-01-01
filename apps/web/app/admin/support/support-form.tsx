'use client';

import { useActionState } from 'react';
import { lookupSupportCase, type SupportResult } from '../../../server/actions/admin-support';
import { buttonStyles } from '../../../components/ui/button';

const initial:SupportResult={status:'idle'};
export function SupportForm() {
  const [result,action,pending]=useActionState(lookupSupportCase,initial);
  return <form action={action} className="grid gap-4">
    <label className="grid gap-1 text-sm font-medium">Member ID<input name="member_id" required autoComplete="off" className="min-h-11 rounded-md border bg-background px-3" /></label>
    <label className="grid gap-1 text-sm font-medium">Authorized case ID<input name="case_id" required autoComplete="off" className="min-h-11 rounded-md border bg-background px-3" /></label>
    <button className={buttonStyles({className:'justify-self-start'})} disabled={pending}>{pending?'Checking authorization…':'Look up case'}</button>
    <div aria-live="polite" aria-atomic="true">
      {!pending&&result.status==='denied'?<p className="text-sm text-destructive">The case could not be accessed. Check the authorized IDs or reload this page to verify your authenticator again.</p>:null}
      {!pending&&result.status==='success'?<dl className="grid gap-2 rounded-md border p-4 text-sm">
        <div><dt className="font-medium">Member ID</dt><dd className="break-all">{result.memberId}</dd></div>
        <div><dt className="font-medium">Latest subscription plan</dt><dd>{result.planCode??'None recorded'}</dd></div>
        <div><dt className="font-medium">Latest subscription status</dt><dd>{result.subscriptionStatus??'None recorded'}</dd></div>
      </dl>:null}
    </div>
  </form>;
}
