import { requireLegacyPage } from '../../lib/data/legacy-page';
import { AppShell } from '../../components/layout/app-shell';
import { Alert } from '../../components/ui/alert';
import { EmptyState } from '../../components/ui/empty-state';
import { Card, CardContent, CardHeader } from '../../components/ui/card';
import { PageHeader } from '../../components/ui/headings';
import { GoalList, PrivacyForm } from '../../features/coaching/components';
import { getClientCoachingFoundation } from '../../lib/data/coaching';
export default async function CoachingPage(props:{searchParams: Promise<{error?:string;message?:string}>}) {
  requireLegacyPage();

  const searchParams = await props.searchParams;
  const data=await getClientCoachingFoundation();return <AppShell active="coaching"><div className="grid gap-6"><PageHeader eyebrow="Your coaching" title="Coaching" description="See your assigned focus and control what summary data is shared."/>{searchParams.error?<Alert variant="error">{searchParams.error}</Alert>:null}{searchParams.message?<Alert variant="success">{searchParams.message}</Alert>:null}{!data.summary?<EmptyState title="No coach assigned" description="A TFK administrator must create a coaching relationship. You cannot self-assign."/>:<><Card><CardHeader title={data.summary.coach_name} description={`Relationship: ${data.summary.relationship.status}`}/><CardContent className="text-sm">Active goals: {data.summary.active_goal_count}{data.summary.next_target_date?<><br/>Next target: {data.summary.next_target_date}</>:null}</CardContent></Card><GoalList goals={data.goals}/><Card><CardHeader title="Notes shared with you"/><CardContent className="grid gap-3">{data.notes.length?data.notes.map(n=><p key={n.id} className="rounded-lg border p-3 text-sm">{n.note}</p>):<p className="text-sm text-muted-foreground">No shared notes.</p>}</CardContent></Card>{data.privacyUnavailable ? <Alert variant="error">Sharing settings could not be loaded. Reload before changing your preferences.</Alert> : <PrivacyForm privacy={data.privacy} relationshipId={data.summary.relationship.id}/>}</>}</div></AppShell>
}
