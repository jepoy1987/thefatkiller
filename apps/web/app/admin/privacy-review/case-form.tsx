'use client';
import {useActionState} from 'react';
import {reviewCase,type ReviewResult} from '../../../server/actions/review-fulfillment';
import {reviewKinds} from '../../../features/safety/member-account';
import {outcomes} from '../../../features/safety/review-fulfillment';
const initial:ReviewResult={status:'idle'};
export function ReviewCaseForm(){
 const [result,action,pending]=useActionState(reviewCase,initial);
 return <section className="space-y-4">
  <form action={action} className="space-y-4 rounded-xl border p-4">
   <label className="block">Owner-issued case ID<input name="caseId" required autoComplete="off" className="block w-full rounded-lg border bg-background p-3"/></label>
   <input type="hidden" name="choice" value="inspect"/>
   <button className="min-h-11 rounded-lg border px-4 font-semibold" disabled={pending}>Inspect authorized case</button>
  </form>
  {result.status==='denied'&&<p role="alert">Case unavailable. Verify your approved authenticator and case grant.</p>}
  {result.status==='success'&&<div className="space-y-3 rounded-xl border p-4" aria-live="polite">
    <h2 className="font-bold">{reviewKinds[result.case.kind]}</h2>
    <p className="break-all text-sm">Member ID: {result.case.targetId}</p><p className="text-sm">Request revision: {result.case.revision}</p>
    <p className="text-sm">Grant expires: {result.case.expiresAt}</p>
    {result.case.outcome?<p role="status">{outcomes[result.case.outcome]}</p>:<form action={action} className="space-y-3">
     <input type="hidden" name="caseId" value={result.case.caseId}/>
     <label className="flex gap-2"><input type="checkbox" name="confirm" value="yes" required/>Record the authorized local resolution. No external billing or support action will be performed.</label>
     <button className="min-h-11 rounded-lg bg-primary px-4 font-semibold text-primary-foreground" name="choice" value="resolve" disabled={pending}>Record resolution</button>
     {(result.case.kind==='billing_support'||result.case.kind==='cancellation_review')&&<button className="min-h-11 rounded-lg border px-4 font-semibold" name="choice" value="verify" disabled={pending}>Record with fresh sandbox evidence</button>}
    </form>}
  </div>}
 </section>;
}
