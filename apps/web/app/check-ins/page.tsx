import { requireLegacyPage } from '../../lib/data/legacy-page';
import { AppShell } from '../../components/layout/app-shell';import { Alert } from '../../components/ui/alert';import { PageHeader } from '../../components/ui/headings';import { DailyCheckInSection,HabitsSection,ScoreCard,WeeklyCheckInSection } from '../../features/accountability/components';import { getAccountabilityFoundation } from '../../lib/data/accountability';
export default async function CheckInsPage(props:{searchParams: Promise<{error?:string;message?:string}>}) {
  requireLegacyPage();

  const searchParams = await props.searchParams;
  const data=await getAccountabilityFoundation();return <AppShell active="check-ins"><div className="grid gap-6"><PageHeader eyebrow="Accountability" title="Did I do the things that matter today?" description="Build momentum with habits, short reflections, and an explainable consistency score."/>{searchParams.error?<Alert variant="error">{searchParams.error}</Alert>:null}{searchParams.message?<Alert variant="success">{searchParams.message}</Alert>:null}<div className="grid gap-6 xl:grid-cols-[1fr_0.75fr]"><HabitsSection habits={data.habits} completions={data.completions} summary={data.summary}/><ScoreCard summary={data.summary}/></div><DailyCheckInSection today={data.summary.today} entries={data.dailyCheckIns}/><WeeklyCheckInSection weekStart={data.summary.weekStart} entries={data.weeklyCheckIns}/></div></AppShell>
}
