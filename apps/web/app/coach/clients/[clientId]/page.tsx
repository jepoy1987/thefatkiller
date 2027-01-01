import { requireLegacyPage } from '../../../../lib/data/legacy-page';
import Link from 'next/link';
import { canUseReports } from '../../../../lib/data/reports';
import { CoachTraining } from '../../../../features/training/coach';
import { coachingScore, displayWeight } from '../../../../features/coaching/domain';
import { AppShell } from '../../../../components/layout/app-shell';
import { Alert } from '../../../../components/ui/alert';
import { Card, CardContent, CardHeader } from '../../../../components/ui/card';
import { PageHeader } from '../../../../components/ui/headings';
import { CoachGoalForm, CoachNotePanel, GoalList } from '../../../../features/coaching/components';
import { getCoachClientDetail } from '../../../../lib/data/coaching';
export default async function CoachClientPage(
  props:{params: Promise<{clientId:string}>;searchParams: Promise<{error?:string;message?:string}>}
) {
  requireLegacyPage();

  const searchParams = await props.searchParams;
  const params = await props.params;
  const {summary,goals,notes}=await getCoachClientDetail(params.clientId);const score=coachingScore(summary);const reportsAllowed=await canUseReports();return <AppShell active="coach"><div className="grid gap-6"><PageHeader eyebrow="Client review" title={summary.display_name} description={`Client-local timezone: ${summary.timezone}`}/>{searchParams.error?<Alert variant="error">{searchParams.error}</Alert>:null}{searchParams.message?<Alert variant="success">{searchParams.message}</Alert>:null}<div className="grid gap-4 md:grid-cols-3"><Card><CardHeader title="Progress"/><CardContent className="text-sm">Starting: {displayWeight(summary.goal?.starting_weight,summary.unit_system)}<br/>Current: {displayWeight(summary.progress?.latest_weight,summary.unit_system)}<br/>Goal: {displayWeight(summary.goal?.goal_weight,summary.unit_system)}<br/>7-day change: {displayWeight(summary.progress?.change_7d,summary.unit_system)}<br/>30-day change: {displayWeight(summary.progress?.change_30d,summary.unit_system)}</CardContent></Card><Card><CardHeader title="Nutrition"/><CardContent className="text-sm">Logged: {summary.nutrition?.logged_days_7d??'Not shared'}/7<br/>Protein: {summary.nutrition?.protein_days_7d??'—'}/7<br/>Water: {summary.nutrition?.water_days_7d??'—'}/7</CardContent></Card><Card><CardHeader title={score ? `TFK Score ${score.overall}` : 'TFK Score not shared'}/><CardContent className="text-sm">{score ? <>Nutrition {score.breakdown.nutrition}/30 · Hydration {score.breakdown.hydration}/15<br/>Habits {score.breakdown.habits}/30 · Check-ins {score.breakdown.checkIns}/15 · Progress {score.breakdown.progress}/10</> : 'The complete score requires all scoring summaries to be shared.'}</CardContent></Card></div>{summary.glp1_summary?<Card><CardHeader title="GLP-1 summary" description="Client-consented observational summary only."/><CardContent className="text-sm">Medication: {summary.glp1_summary.active_medication??'Not recorded'}<br/>Recent symptom log: {summary.glp1_summary.recent_symptom_log_exists?'Yes':'No'}</CardContent></Card>:null}{reportsAllowed?<Link href={'/coach/clients/'+params.clientId+'/reports'} className="font-semibold text-primary">Open client reports →</Link>:null}<CoachTraining clientId={params.clientId} timezone={summary.timezone}/><CoachGoalForm clientId={params.clientId}/><GoalList goals={goals} coach/><CoachNotePanel clientId={params.clientId} notes={notes}/></div></AppShell>
}
