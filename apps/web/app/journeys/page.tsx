import { requireLegacyPage } from '../../lib/data/legacy-page';
import Link from 'next/link';
import { AppShell } from '../../components/layout/app-shell';
import { PageHeader, SectionHeader } from '../../components/ui/headings';
import { Card, CardHeader, CardContent } from '../../components/ui/card';
import { buttonStyles } from '../../components/ui/button';
import { journeys, mealJournalIdeas, starterWorkouts } from '../../features/journeys/catalog';
import { requireCurriculumAccess } from '../../features/journeys/access';
import { getReviewedSteps } from '../../features/journeys/progress';
import { CurriculumUnavailable, ReviewNotice } from '../../features/journeys/components';

export const dynamic = 'force-dynamic';

export default async function JourneysPage() {
  requireLegacyPage();

  const { allowed, supabase, user } = await requireCurriculumAccess();
  const reviewed = allowed ? await getReviewedSteps(supabase, user.id) : [];
  return <AppShell active="journeys"><div className="grid min-w-0 gap-6">
    <PageHeader title="Your TFK journey" description="Explore the three paths and connect what you learn with the tools in your account. There is no required order, deadline or outcome." />
    {!allowed ? <CurriculumUnavailable /> : <>
      <ReviewNotice />
      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" aria-label="Guided journeys">
        {journeys.map(journey => <Card key={journey.id}>
          <CardHeader title={journey.name} description={journey.title} />
          <CardContent className="grid gap-4"><p className="text-sm leading-6">{journey.description}</p><p className="text-sm font-semibold">{reviewed.filter(step => step.phase === journey.id).length} of {journey.steps.length} steps reviewed</p>
            <Link className={buttonStyles({ className: 'w-fit' })} href={`/journeys/${journey.id}`}>Explore {journey.name}</Link>
          </CardContent>
        </Card>)}
      </section>
      <section className="grid gap-3" aria-label="Meal journaling library"><SectionHeader title="Meal journaling library" description="Examples of how to describe meals you have already chosen. No nutrition values or meal targets are assigned." />
        <div className="grid gap-3 sm:grid-cols-2">{mealJournalIdeas.map(idea => <Card key={idea.name}><CardHeader title={idea.name} /><CardContent><p className="text-sm leading-6">{idea.details}</p></CardContent></Card>)}</div>
        <Link href="/nutrition#manual-food-logging" className={buttonStyles({ variant: 'outline', className: 'w-fit' })}>Open food journal</Link>
      </section>
      <section className="grid gap-3" aria-label="Starter workout library"><SectionHeader title="Starter workout library" description="Editable activity-log layouts. Review the exercises and save your own copy if appropriate. No targets are prescribed." />
        <div className="grid gap-3 sm:grid-cols-2">{starterWorkouts.map(workout => <Card key={workout.id}><CardHeader title={workout.name} /><CardContent className="grid gap-3"><p className="text-sm leading-6">{workout.description}</p><ul className="list-disc pl-5 text-sm">{workout.exercises.map(exercise => <li key={exercise}>{exercise}</li>)}</ul><Link className={buttonStyles({ variant: 'outline', className: 'w-fit' })} href={`/training/workouts/new?starter=${workout.id}`}>Review and customize<span className="sr-only"> {workout.name}</span></Link></CardContent></Card>)}</div>
      </section>
    </>}
  </div></AppShell>;
}
