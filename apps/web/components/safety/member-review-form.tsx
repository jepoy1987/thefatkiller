import { formatRecordedDate, reviewKinds, type ReviewKind } from '../../features/safety/member-account';
import { changeMemberReview } from '../../server/actions/member-account';

export function MemberReviewForm({kind,review}:{kind:ReviewKind;review?:{state:'queued_local'|'withdrawn';revision:number;updatedAt:string}}) {
  const queued=review?.state==='queued_local';
  return <section className="space-y-3 rounded-xl border p-4">
    <h2 className="font-semibold">{reviewKinds[kind]}</h2>
    {kind==='cancellation_review' && <p className="text-sm">This records a review request only. It does not cancel a subscription or stop charges.</p>}
    {review && <p role="status" className="text-sm">{queued?'Queued locally; not delivered':'Withdrawn locally'} · {formatRecordedDate(review.updatedAt)} UTC</p>}
    <form action={changeMemberReview} className="space-y-3">
      <input type="hidden" name="kind" value={kind}/><input type="hidden" name="choice" value={queued?'withdraw':'submit'}/>
      <input type="hidden" name="revision" value={review?.revision??''}/>
      <label className="flex items-start gap-2"><input type="checkbox" name="confirm" value="yes" required className="mt-1"/>{queued?'I want to withdraw this local request.':'I want to record this local review request.'}</label>
      <button className="min-h-11 rounded-lg border px-4 py-2 font-semibold">{queued?'Withdraw request':'Record request'}</button>
    </form>
  </section>;
}
