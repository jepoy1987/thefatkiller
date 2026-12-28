import { Card } from './card';

type StatCardProps = {
  label: string;
  value: string;
  helper: string;
  progress: number | null;
};

export function StatCard({ label, value, helper, progress }: StatCardProps) {
  return (
    <Card className="min-w-0 p-4 tabular-nums sm:p-5">
      <h3 className="text-sm font-semibold text-muted-foreground">{label}</h3>
      <p className="mt-2 break-words text-2xl font-bold tracking-tight">{value}</p>
      {progress !== null && (
        <div aria-hidden="true" className="mt-4 h-2 overflow-hidden rounded-full bg-muted">
          <div
            className={progress > 1 ? 'h-full bg-orange-700' : 'h-full bg-green-700'}
            style={{ width: Math.min(100, Math.max(0, progress * 100)) + '%' }}
          />
        </div>
      )}
      <p className="mt-3 text-sm text-muted-foreground">{helper}</p>
    </Card>
  );
}
