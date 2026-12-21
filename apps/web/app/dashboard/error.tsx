'use client';

import Link from 'next/link';

export default function DashboardError({ reset }: { reset: () => void }) {
  return (
    <main className="mx-auto max-w-lg px-5 py-16">
      <h1 className="text-2xl font-bold">Today’s dashboard is unavailable</h1>
      <p role="alert" className="my-4">We couldn’t load your plan. If you just saved an entry, check its status before submitting it again.</p>
      <div className="flex flex-wrap gap-3">
        <button onClick={reset} className="rounded-lg bg-black px-4 py-3 font-bold text-white">Try again</button>
        <Link href="/dashboard" className="rounded-lg border px-4 py-3 font-semibold">Back to Today</Link>
      </div>
    </main>
  );
}
