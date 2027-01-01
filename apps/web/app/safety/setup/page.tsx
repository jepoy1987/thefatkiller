import { optionalFeatures, parseOptionalNotices } from '../../../features/safety/optional-consent';
import { grantOptionalConsent, withdrawOptionalConsent } from '../../../server/actions/optional-consent';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { createClient } from '../../../lib/supabase/server';
import { localSafetyFoundationEnabled, parseTrackingStatus } from '../../../features/safety/foundation';
import { logout } from '../../../server/actions/auth';
import { declareTrackingAge, acceptTrackingNotices, grantTrackingProcessing, withdrawTrackingProcessing,
  completeTrackingSetup, recordTrackingCheckIn } from '../../../server/actions/tracking-safety';

export const dynamic = 'force-dynamic';
const button = 'rounded-lg bg-primary px-5 py-3 font-semibold text-primary-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2';
const secondary = 'rounded-lg border px-5 py-3 font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2';

function Notice({ title, document }: { title: string; document: { version: string; text: string } }) {
  return <section className="rounded-lg border p-4"><h2 className="font-bold">{title}</h2>
    <p className="text-sm">Version {document.version}</p><p className="mt-3 whitespace-pre-wrap break-words">{document.text}</p></section>;
}
export default async function TrackingSetupPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  if (!localSafetyFoundationEnabled(process.env)) notFound();
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) redirect('/login');
  const result = await supabase.rpc('tfk_tracking_status');
  const status = result.error ? null : parseTrackingStatus(result.data);
  const optional = status?.stage === 'tracking_ready' ? await supabase.rpc('tfk_optional_feature_status') : null;
  const notices = optional && !optional.error ? parseOptionalNotices(optional.data) : null;
  const query = await searchParams;
  return <main className="mx-auto max-w-xl space-y-6 px-4 py-10">
    <header><p className="text-sm font-semibold">The Fat Killer · Local review</p><h1 className="mt-2 text-3xl font-bold">Tracking-only setup</h1>
      <p className="mt-2">No weight, targets or scores are required. This review does not provide medical or nutrition advice.</p></header>
    {query.error && <p role="alert">This request could not be completed. Review the current step and try again.</p>}
    {(!status || status.stage === 'policy_unavailable') && <p role="status">Setup is unavailable until policy review is complete. No tracking is enabled.</p>}
    {status?.stage === 'restricted' && <p role="status">You cannot continue with tracking at this time. Contact support if your eligibility needs review.</p>}
    {status?.stage === 'eligibility_required' && <form action={declareTrackingAge} className="space-y-4">
      <h2 className="text-xl font-bold">Adult eligibility</h2>
      <p>Tracking is available to adults aged 18 or over. Your date of birth is used to check eligibility; this foundation does not store the date.</p>
      <label className="block font-medium">Date of birth<input className="mt-2 block w-full rounded-lg border bg-background p-3" name="birth" type="date" required autoComplete="off" /></label>
      <button className={button}>Check eligibility</button></form>}
    {status?.stage === 'notices_required' && 'policyId' in status && <form action={acceptTrackingNotices} className="space-y-4">
      <Notice title="Terms" document={status.terms}/><Notice title="Privacy notice" document={status.privacy}/>
      <input type="hidden" name="policyId" value={status.policyId}/><input type="hidden" name="terms" value={status.terms.digest}/><input type="hidden" name="privacy" value={status.privacy.digest}/>
      <label className="flex gap-3"><input type="checkbox" name="accept" value="yes" required/>I accept these terms.</label>
      <label className="flex gap-3"><input type="checkbox" name="ack" value="yes" required/>I acknowledge this privacy notice.</label>
      <button className={button}>Continue</button></form>}
    {status?.stage === 'processing_required' && 'policyId' in status && <form action={grantTrackingProcessing} className="space-y-4">
      <Notice title="Tracking data choice" document={status.processing}/>
      <input type="hidden" name="policyId" value={status.policyId}/><input type="hidden" name="processing" value={status.processing.digest}/>
      <label className="flex gap-3"><input type="checkbox" name="grant" value="yes" required/>I choose to enable tracking data processing.</label>
      <p>You can leave without enabling tracking and withdraw your choice later.</p><button className={button}>Enable tracking</button></form>}
    {status?.stage === 'setup_required' && <form action={completeTrackingSetup} className="space-y-4">
      <p>Start with a neutral check-in. AI, medication journaling, sensitive coaching sharing, targets, weight and scoring are not part of this review.</p>
      <button className={button}>Finish tracking-only setup</button></form>}
    {status?.stage === 'tracking_ready' && 'checkedInToday' in status && <section className="space-y-4">
      <Link className="block underline font-semibold" href="/member">Open tracking dashboard</Link><h2 className="text-xl font-bold">Your check-in</h2><p>Optional. There is no streak, score or progress target.</p>
      {status.checkedInToday ? <p role="status">Check-in recorded for today.</p> : <form action={recordTrackingCheckIn}><button className={button}>Record a check-in</button></form>}
    </section>}
    {status?.stage === 'tracking_ready' && <section className="space-y-4 border-t pt-5">
      <h2 className="text-xl font-bold">Optional feature permissions</h2>
      <p>These features remain unavailable. A separate choice does not activate a feature.</p>
      {notices === null ? <p role="status">Permissions could not be loaded.</p> : notices.length === 0 ? <p>No approved notices are available.</p> : notices.map(notice => <form key={notice.feature} action={grantOptionalConsent} className="space-y-3 rounded-lg border p-4">
        <Notice title={optionalFeatures[notice.feature]} document={{version:notice.version,text:notice.notice}}/>
        <input type="hidden" name="feature" value={notice.feature}/><input type="hidden" name="document" value={notice.documentId}/><input type="hidden" name="generation" value={notice.generation}/><input type="hidden" name="digest" value={notice.digest}/>
        {notice.consentCurrent ? <p role="status">Choice recorded. Feature unavailable.</p> : <><label className="flex gap-3"><input type="checkbox" name="agree" value="yes" required/>I choose to grant this separate permission.</label><button className={secondary}>Record permission</button></>}
      </form>)}
    </section>}
    <footer className="space-y-4 border-t pt-5">
      <form action={withdrawOptionalConsent} className="space-y-2"><label className="block">Withdraw an optional feature permission<select className="block w-full rounded-lg border bg-background p-3" name="feature" required><option value="">Select feature</option>{Object.entries(optionalFeatures).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label><button className={secondary}>Withdraw feature permission</button></form>
      <Link className="block underline" href="/settings/privacy">Privacy and data</Link>
      <Link className="block underline" href="/settings/billing">Billing summary</Link>
      <Link className="block underline" href="/settings/account">Account deletion</Link>
      <form action={withdrawTrackingProcessing}><button className={secondary}>Withdraw tracking permission</button></form>
      <form action={logout}><button className={secondary}>Sign out</button></form>
      <p className="text-sm">For eligibility or privacy requests, ask your reviewer for the approved support contact. Do not send health details by email.</p>
    </footer>
  </main>;
}
