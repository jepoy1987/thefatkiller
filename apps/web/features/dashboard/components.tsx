import type { DashboardTarget, TodayDashboardData } from '@tfk/types';
import { Card, CardContent, CardHeader } from '../../components/ui/card';
import Link from 'next/link';
import { StatCard } from '../../components/ui/stat-card';
export { DashboardAccountability } from '../accountability/components';

const formatTarget = (target: DashboardTarget) => `${target.current.toLocaleString()} / ${target.target.toLocaleString()}${target.unit ? ` ${target.unit}` : ''}`;

export function DashboardHeader({ name }: { name: string }) {
  return (
    <header className="flex flex-wrap items-center justify-between gap-4 rounded-2xl bg-[#151515] p-4 text-white sm:gap-6 sm:p-8">
      <div className="min-w-0">
        <p className="text-xs font-bold uppercase tracking-[.18em] text-[#c8fa24]">Today</p>
        <h1 className="my-2 break-words text-2xl font-extrabold tracking-tight sm:text-4xl">Welcome, {name}</h1>
        <p className="text-sm text-zinc-200">Start with one small step. Every entry helps you see your week.</p>
      </div>
      <div className="flex flex-wrap gap-2 text-sm font-bold sm:gap-3">
        <Link href="/nutrition" className="rounded-lg bg-[#c8fa24] px-4 py-3 text-black hover:bg-white">Nutrition</Link>
        <Link href="/check-ins" className="rounded-lg border border-white/60 px-4 py-3 hover:bg-white/15">Check-ins</Link>
      </div>
    </header>
  );
}

export function TargetCard({ target }: { target: DashboardTarget }) {
  const nutrition = target.key === 'calories' || target.key === 'protein' || target.key === 'carbs' || target.key === 'fat';
  const remaining = Math.max(target.target - target.current, 0);
  const helper = target.current > target.target ? `${(target.current - target.target).toLocaleString()}${target.unit ? ` ${target.unit}` : ''} over target` : `${remaining.toLocaleString()}${target.unit ? ` ${target.unit}` : ''} remaining`;
  return (
    <StatCard
      label={target.label}
      value={formatTarget(target)}
      helper={nutrition ? 'Logged / saved target' : helper}
      progress={!nutrition && target.target > 0 ? target.current / target.target : null}
    />
  );
}

export function WeightGoalCard({ weightGoal }: Pick<TodayDashboardData, 'weightGoal'>) {
  return <Card><CardHeader title="Weight goal" description="Your latest logged weight and current target." /><CardContent><div className="grid grid-cols-3 gap-2 break-words tabular-nums"><div><p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Starting</p><p className="mt-1 text-xl font-bold">{weightGoal.starting} <span className="text-sm font-semibold text-muted-foreground">{weightGoal.unit}</span></p></div><div><p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Current</p><p className="mt-1 text-xl font-bold">{weightGoal.current} <span className="text-sm font-semibold text-muted-foreground">{weightGoal.unit}</span></p></div><div><p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Goal</p><p className="mt-1 text-xl font-bold">{weightGoal.target} <span className="text-sm font-semibold text-muted-foreground">{weightGoal.unit}</span></p></div></div></CardContent></Card>;
}

export function NextActionsCard({ actions }: { actions: string[] }) {
  return (
    <Card>
      <CardHeader title="Next actions" description="Your priorities for today" />
      <CardContent>
        {actions.length ? (
          <ol className="grid gap-3">
            {actions.map((action, index) => (
              <li key={action} className="flex items-start gap-3 text-sm leading-6">
                <span className="size-6 shrink-0 rounded-full bg-[#c8fa24] text-center font-bold text-black" aria-hidden="true">{index + 1}</span>
                {action}
              </li>
            ))}
          </ol>
        ) : <p role="status">No actions scheduled for today.</p>}
      </CardContent>
    </Card>
  );
}
