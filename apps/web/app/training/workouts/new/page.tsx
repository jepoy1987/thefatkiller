import { requireLegacyPage } from '../../../../lib/data/legacy-page';
import { AppShell } from '../../../../components/layout/app-shell';
import { PageHeader } from '../../../../components/ui/headings';
import { WorkoutEditor } from '../../../../features/training/editors';
import { getExerciseLibrary, requireTrainingAccess } from '../../../../lib/data/training';
import { createClient } from '../../../../lib/data/client';
import { getProfile } from '../../../../lib/data/profile';
import { notFound, redirect } from 'next/navigation';
import Link from 'next/link';
import { getStarterWorkout, resolveStarterExercises } from '../../../../features/journeys/catalog';
import { curriculumPreviewEnabled } from '../../../../features/journeys/preview';
import { ReviewNotice } from '../../../../features/journeys/components';
import type { Exercise } from '@tfk/types';

export default async function NewWorkoutPage({ searchParams }: { searchParams: Promise<{ starter?: string }> }) {
  requireLegacyPage();

  const supabase = await createClient(); const access = await requireTrainingAccess(supabase);
  if (!access.allowed) redirect('/training');
  const { starter: starterId } = await searchParams;
  const preset = starterId && curriculumPreviewEnabled(process.env) ? getStarterWorkout(starterId) : undefined;
  if (starterId && !preset) notFound();
  const [exercises, profile] = await Promise.all([getExerciseLibrary(), getProfile(supabase, access.user.id)]);
  if (!profile.onboarding_completed) redirect('/onboarding');
  let starter: { name: string; description: string; exerciseIds: string[] } | undefined;
  let editorExercises = exercises;
  if (preset) {
    // Query the shared subset separately so many private records cannot hide a preset.
    const { data, error } = await supabase.from('exercises').select('*').eq('is_active', true).is('owner_user_id', null).in('name', [...preset.exercises]);
    if (error) throw new Error('Starter layout could not be loaded.');
    const shared = (data ?? []) as Exercise[];
    const resolved = resolveStarterExercises(preset, shared);
    if (!resolved) return <AppShell active="training"><div className="grid max-w-3xl gap-5"><PageHeader title="Starter layout unavailable" description="One or more exercises are unavailable. Create a custom workout instead." /><Link href="/training/workouts/new" className="font-semibold text-primary">Create custom workout</Link><Link href="/journeys" className="font-semibold text-primary">Return to starter library</Link></div></AppShell>;
    starter = { name: preset.name, description: preset.description, exerciseIds: resolved.map(exercise => exercise.id) };
    editorExercises = [...new Map([...exercises, ...resolved].map(exercise => [exercise.id, exercise])).values()];
  }
  return <AppShell active="training"><div className="grid max-w-3xl gap-5"><Link href={preset ? '/journeys' : '/training'} className="text-sm text-primary">← {preset ? 'Starter library' : 'Training'}</Link><PageHeader title={preset ? 'Review starter workout' : 'Create workout'} description={preset ? 'Review and customize this layout. Nothing is saved until you choose Save workout.' : 'Choose exercises, set targets, and arrange their order.'} />{preset ? <ReviewNotice /> : null}<WorkoutEditor key={preset?.id ?? 'custom'} exercises={editorExercises} units={profile.unit_system} starter={starter} /></div></AppShell>;
}
