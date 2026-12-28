import type { HTMLAttributes, ReactNode } from 'react';
import { clsx } from 'clsx';

export function Card({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={clsx('rounded-xl border bg-card shadow-card', className)} {...props} />;
}

export function CardHeader({ title, description, action, className }: { title: string; description?: string; action?: ReactNode; className?: string }) {
  return <div className={clsx('flex flex-wrap items-start justify-between gap-3 border-b px-4 py-3 sm:flex-nowrap sm:gap-4 sm:px-6 sm:py-4', className)}><div className="min-w-0 flex-1 break-words"><h2 className="text-base font-bold tracking-tight">{title}</h2>{description ? <p className="mt-1 text-sm leading-6 text-muted-foreground">{description}</p> : null}</div>{action}</div>;
}

export function CardContent({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={clsx('p-4 sm:p-6', className)} {...props} />;
}
