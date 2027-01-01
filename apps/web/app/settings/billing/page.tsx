import {parseFulfillments,outcomes} from '../../../features/safety/review-fulfillment';
import {parseSandboxEvidence} from '../../../features/safety/comprehensive-privacy';
import Link from 'next/link';
import { requireLocalMember } from '../../../lib/data/member-account';
import { formatRecordedDate, parseBillingSummary, parseReviewStatus } from '../../../features/safety/member-account';
import { MemberReviewForm } from '../../../components/safety/member-review-form';

export const dynamic='force-dynamic';
export default async function BillingPage({searchParams}:{searchParams:Promise<{error?:string}>}) {
  const {supabase}=await requireLocalMember();
  const [summary,requests,resolutions,evidence]=await Promise.all([supabase.rpc('tfk_member_billing_summary'),supabase.rpc('tfk_member_review_status'),supabase.rpc('tfk_member_fulfillment_status'),supabase.rpc('tfk_member_sandbox_billing_evidence')]);
  const sandbox=evidence.error?null:parseSandboxEvidence(evidence.data);
  const fulfilled=resolutions.error?null:parseFulfillments(resolutions.data);
  const billing=summary.error?null:parseBillingSummary(summary.data);
  const reviews=requests.error?null:parseReviewStatus(requests.data);
  const query=await searchParams;
  return <main className="mx-auto max-w-2xl space-y-6 px-4 py-10">
    <Link href="/member" className="underline">Return to tracking</Link>
    <h1 className="text-3xl font-bold">Billing summary</h1>
    <p>This is a read-only view of the local subscription record, not a live payment-provider check. No payment can be made or canceled here.</p>
    {query.error&&<p role="alert">Request could not be saved. Reload and try again.</p>}
    <section className="space-y-3 rounded-xl border p-4">
      {billing===null?<p role="status">Billing summary is unavailable.</p>:billing.kind==='none'?<p role="status">No subscription record found.</p>:<>
        <h2 className="text-xl font-bold">{billing.plan}</h2>
        <dl className="grid gap-3 sm:grid-cols-2"><div><dt className="text-sm">Recorded status</dt><dd className="font-semibold">{billing.status.replaceAll('_',' ')}</dd></div>
          <div><dt className="text-sm">Record type</dt><dd>{billing.kind}</dd></div>
          <div><dt className="text-sm">Recorded period end (UTC)</dt><dd>{billing.periodEnd?formatRecordedDate(billing.periodEnd):'Not recorded'}</dd></div>
          <div><dt className="text-sm">Cancellation scheduled in record</dt><dd>{billing.cancelAtPeriodEnd?'Yes':'No'}</dd></div></dl>
        <p className="text-sm">Record updated {formatRecordedDate(billing.recordUpdatedAt)} UTC.</p>
      </>}
    </section>
    <h2 className="text-xl font-bold">Billing review requests</h2><p>These requests remain local and are not delivered. Recording a cancellation review does not cancel billing or stop charges.</p>
    {reviews===null?<p role="status">Requests could not be loaded.</p>: (['billing_support','cancellation_review'] as const).map(kind=><MemberReviewForm key={kind} kind={kind} review={reviews.find(r=>r.kind===kind)}/>)}
    {fulfilled===null?<p role="status">Review status unavailable.</p>:fulfilled.filter(r=>r.kind==='billing_support'||r.kind==='cancellation_review').map(r=><p role="status" key={r.kind}>{outcomes[r.outcome]}</p>)}
    <section className="space-y-2 rounded-xl border p-4"><h2 className="font-semibold">Sandbox reconciliation evidence</h2><p>Historical test-mode evidence only, not live payment or cancellation confirmation.</p>{sandbox===null?<p role="status">Evidence unavailable.</p>:sandbox.length===0?<p>No verified sandbox evidence.</p>:sandbox.map(e=><div key={e.kind}><p>{e.kind.replaceAll('_',' ')}: {e.status.replaceAll('_',' ')}</p><p>Cancellation scheduled in sandbox: {e.cancelAtPeriodEnd?'Yes':'No'}</p><p>Receipt recorded {formatRecordedDate(e.receiptRecordedAt)} UTC.</p></div>)}</section>
    <Link href="/settings/privacy"  className="block underline">Privacy and data</Link>
  </main>;
}
