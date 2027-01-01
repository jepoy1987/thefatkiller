import Link from 'next/link';
import { redirect } from 'next/navigation';
import { requireLocalMember } from '../../lib/data/member-account';
import { parseTrackingStatus } from '../../features/safety/foundation';
import { recordMemberCheckIn } from '../../server/actions/member-account';
import { logout } from '../../server/actions/auth';

export const dynamic='force-dynamic';
export default async function MemberPage({searchParams}:{searchParams:Promise<{error?:string}>}) {
  const {supabase}=await requireLocalMember();
  const {data,error}=await supabase.rpc('tfk_tracking_status');
  const status=error?null:parseTrackingStatus(data);
  if(status?.stage!=='tracking_ready'||!('checkedInToday' in status)) redirect('/safety/setup');
  const query=await searchParams;
  return <main className="mx-auto max-w-2xl space-y-7 px-4 py-10">
    <header><p className="text-sm font-semibold">The Fat Killer · Local review</p><h1 className="mt-2 text-3xl font-bold">Your tracking space</h1>
      <p className="mt-2">A simple, optional check-in. There are no goals, scores or streaks.</p></header>
    <section className="space-y-4 rounded-2xl border bg-card p-5">
      <h2 className="text-xl font-bold">Today&apos;s check-in</h2>
      {query.error&&<p role="alert">Check-in could not be saved. Review your current permissions and try again.</p>}
      {status.checkedInToday?<p role="status">Check-in recorded for today.</p>:<form action={recordMemberCheckIn}><button className="min-h-11 rounded-lg bg-primary px-5 py-3 font-semibold text-primary-foreground">Record a check-in</button></form>}
    </section>
    <nav aria-label="Account services" className="grid gap-3 sm:grid-cols-2">
      <Link className="rounded-xl border p-4 font-semibold" href="/safety/setup">Eligibility and preferences</Link>
      <Link className="rounded-xl border p-4 font-semibold" href="/settings/privacy">Privacy and data</Link>
      <Link className="rounded-xl border p-4 font-semibold" href="/settings/billing">Billing summary</Link>
      <Link className="rounded-xl border p-4 font-semibold" href="/settings/account">Account deletion</Link>
    </nav><form action={logout}><button className="min-h-11 rounded-lg border px-5 py-2 font-semibold">Sign out</button></form>
  </main>;
}
