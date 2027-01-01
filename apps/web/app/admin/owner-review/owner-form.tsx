'use client';
import {useActionState} from 'react';
import {ownerReview,type OwnerResult} from '../../../server/actions/owner-review';
import {reviewKinds} from '../../../features/safety/member-account';
const initial:OwnerResult={status:'idle'};
const input='block w-full rounded-lg border bg-background p-3';
export function OwnerReviewForm(){
 const [result,action,pending]=useActionState(ownerReview,initial);
 return <section className="space-y-4">
 <form action={action} className="space-y-3 rounded-xl border p-4">
 <h2 className="font-semibold">Issue exact case</h2>
 <label className="block">Operator ID<input name="operator" required autoComplete="off" className={input}/></label>
 <label className="block">Member ID<input name="target" required autoComplete="off" className={input}/></label>
 <label className="block">Request type<select name="kind" required className={input}><option value="">Choose request</option>{Object.entries(reviewKinds).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
 <label className="block">Request revision<input name="revision" required inputMode="numeric" className={input}/></label>
 <label className="block">Maximum duration (hours)<select name="hours" className={input}>{[1,4,12,24].map(h=><option key={h}>{h}</option>)}</select></label>
 <label className="flex gap-2"><input type="checkbox" name="confirm" value="yes" required/>I have independently verified the operator, member and exact request.</label>
 <button name="choice" value="issue" disabled={pending} className="min-h-11 rounded-lg bg-primary px-4 font-semibold text-primary-foreground">Issue grant</button>
 </form>
 <form action={action} className="space-y-3 rounded-xl border p-4"><h2 className="font-semibold">Revoke a grant you issued</h2>
 <label className="block">Case ID<input name="caseId" required autoComplete="off" className={input}/></label>
 <label className="flex gap-2"><input type="checkbox" name="confirm" value="yes" required/>Revoke this exact grant.</label>
 <button name="choice" value="revoke" disabled={pending} className="min-h-11 rounded-lg border px-4 font-semibold">Revoke grant</button></form>
 {result.status==='issued'?<p role="status" className="break-all">Case issued: {result.caseId}</p>:result.status==='revoked'?<p role="status">Grant revoked.</p>:result.status==='denied'?<p role="alert">Authorization unavailable. Verify your enrollment, MFA and request details.</p>:null}
 </section>;
}
