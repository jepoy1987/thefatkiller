import Link from 'next/link';
import { notFound } from 'next/navigation';
import { AppShell } from '../../../components/layout/app-shell';
import { PageHeader } from '../../../components/ui/headings';
import { Card, CardContent, CardHeader } from '../../../components/ui/card';
import { buttonStyles } from '../../../components/ui/button';
import { getJourney } from '../../../features/journeys/catalog';
import { requireCurriculumAccess } from '../../../features/journeys/access';
import { CurriculumUnavailable, ReviewNotice } from '../../../features/journeys/components';

export const dynamic = 'force-dynamic';

export default async function JourneyPage({ params }: { params: Promise<{ phase: string }> }) {
  const { allowed } = await requireCurriculumAccess();
  const { phase } = await params;
  const journey = getJourney(phase);
  if (!journey) notFound();
  return <AppShell active="journeys"><div className="grid max-w-3xl min-w-0 gap-5">
    <Link href="/journeys" className="w-fit text-sm font-semibold text-primary">← All journeys</Link>
    <PageHeader eyebrow={allowed ? journey.name : undefined} title={allowed ? journey.title : 'TFK journeys'} description={allowed ? journey.description : undefined} />
    {!allowed ? <CurriculumUnavailable /> : <>
      <ReviewNotice />
      <ol className="grid gap-4">{journey.steps.map((step, index) => <li key={step.title}><Card><CardHeader title={`${index + 1}. ${step.title}`} description={step.category} /><CardContent className="grid gap-4"><p className="text-sm leading-6">{step.body}</p><Link href={step.href} className={buttonStyles({ variant: 'outline', className: 'w-fit' })}>{step.action}</Link></CardContent></Card></li>)}</ol>
      <Link href="/journeys" className={buttonStyles({ variant: 'outline', className: 'w-fit' })}>Explore another journey</Link>
    </>}
  </div></AppShell>;
}
