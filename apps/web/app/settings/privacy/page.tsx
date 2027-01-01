import {parseFulfillments,outcomes} from '../../../features/safety/review-fulfillment';
import {parseReviewedMediaManifest} from '../../../features/safety/media-privacy';
import Link from 'next/link';
import { requireLocalMember } from '../../../lib/data/member-account';
import { parseReviewStatus } from '../../../features/safety/member-account';
import { MemberReviewForm } from '../../../components/safety/member-review-form';
import { optionalFeatures } from '../../../features/safety/optional-consent';
import { withdrawOptionalConsent } from '../../../server/actions/optional-consent';
import { withdrawTrackingProcessing } from '../../../server/actions/tracking-safety';

export const dynamic='force-dynamic';
export default async function PrivacyPage({searchParams}:{searchParams:Promise<{error?:string}>}) {
  const {supabase}=await requireLocalMember();
  const [result,resolutions,media]=await Promise.all([supabase.rpc('tfk_member_review_status'),supabase.rpc('tfk_member_fulfillment_status'),supabase.rpc('tfk_member_reviewed_media_manifest')]);
  const copies=media.error?null:parseReviewedMediaManifest(media.data);
  const fulfilled=resolutions.error?null:parseFulfillments(resolutions.data);
  const reviews=result.error?null:parseReviewStatus(result.data);
  const query=await searchParams;
  return <main className="mx-auto max-w-2xl space-y-6 px-4 py-10">
    <Link href="/member" className="underline">Return to tracking</Link>
    <h1 className="text-3xl font-bold">Privacy and data</h1>
    {query.error&&<p role="alert">Request could not be saved. Reload and try again.</p>}
    <section className="space-y-3 rounded-xl border p-4"><h2 className="text-xl font-bold">Your tracking data</h2>
      <p>Download your tracking foundation records, including check-ins and consent receipts. This is not a full account export; it excludes legacy health data, photos and billing details.</p>
      <form method="post" action="/api/member/tracking-export"><button className="min-h-11 rounded-lg bg-primary px-5 py-3 font-semibold text-primary-foreground">Download tracking JSON</button></form>
      <p className="text-sm">Keep the downloaded file private. If the export is too large, record a full data access review request below.</p>
    </section>
    <section className="space-y-3 rounded-xl border p-4"><h2 className="text-xl font-bold">Reviewed account export</h2><p>Owner-authorized local delivery of expanded historical records including member-authored notes, nutrition and medication journals. Not a full account export: media bytes in this JSON, shared data, derived AI content and unreviewed fields are excluded. A recent sign-in is required.</p>
      {fulfilled===null?<p role="status">Review status unavailable.</p>:fulfilled.filter(r=>['full_data_access','eligibility_review','privacy_support'].includes(r.kind)).map(r=><div key={r.kind} className="space-y-2"><p role="status">{outcomes[r.outcome]}</p>{r.downloadAvailable?<form method="post" action="/api/member/comprehensive-export"><button className="min-h-11 rounded-lg border px-4 font-semibold">Download expanded account records</button></form>:r.outcome==='export_ready'?<p>Authorization expired or delivery attempts exhausted. Withdraw and submit a fresh request.</p>:null}</div>)}</section>
    <section className="space-y-3 rounded-xl border p-4"><h2 className="text-xl font-bold">Redacted privacy context</h2><p>Counts of your shared-record activity and media inventory. Message bodies, other participants’ identities and private coach records are withheld. This is not a complete privacy request fulfillment and uses one of the shared JSON export attempts.</p>{fulfilled?.some(r=>r.kind==='full_data_access'&&r.downloadAvailable)?<form method="post" action="/api/member/redacted-context"><button className="min-h-11 rounded-lg border px-4 font-semibold">Download redacted context JSON</button></form>:<p>Current export authorization is required.</p>}</section>
    <section className="space-y-3 rounded-xl border p-4"><h2 className="text-xl font-bold">Reviewed media copies</h2><p>Only independently reviewed PNG copies are available. A recent sign-in is required. Keep downloaded files private. Missing, changed, expired or unreviewed originals are not delivered.</p>
    {copies===null?<p role="status">Media status unavailable.</p>:copies.length===0?<p>No reviewed copies available.</p>:copies.map(item=><form key={item.id} method="post" action="/api/member/reviewed-media" className="space-y-2 rounded-lg border p-3"><input type="hidden" name="itemId" value={item.id}/><p>{item.kind==='progress_photo'?'Progress photo':'Food photo'} · {Math.ceil(item.size/1024)} KB · {item.remaining} download(s) remaining</p><button className="min-h-11 rounded-lg border px-4 font-semibold">Download reviewed PNG</button></form>)}
    </section>
    <section className="space-y-3 rounded-xl border p-4"><h2 className="text-xl font-bold">Withdraw permissions</h2><p>Withdrawing stops new tracking; it does not erase previously recorded information.</p>
      <form action={withdrawTrackingProcessing}><button className="min-h-11 rounded-lg border px-4 py-2 font-semibold">Withdraw tracking permission</button></form>
      <form action={withdrawOptionalConsent} className="space-y-3"><label className="block">Optional feature<select name="feature" className="block w-full rounded-lg border bg-background p-3" required><option value="">Select feature</option>{Object.entries(optionalFeatures).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label><button className="min-h-11 rounded-lg border px-4 py-2 font-semibold">Withdraw feature permission</button></form>
    </section>
    <h2 className="text-xl font-bold">Review requests</h2><p>Requests are stored locally for this rehearsal only. They are not sent to a support team and do not complete a privacy request.</p>
    {reviews===null?<p role="status">Requests could not be loaded.</p>: (['full_data_access','eligibility_review','privacy_support'] as const).map(kind=><MemberReviewForm key={kind} kind={kind} review={reviews.find(r=>r.kind===kind)}/>)}
    <Link className="block underline" href="/settings/account">Request account deletion</Link>
  </main>;
}
