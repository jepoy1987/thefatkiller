export default function LoadingDashboard() {
  return (
    <main className="mx-auto max-w-7xl px-4 py-10">
      <p role="status" className="mb-5 font-semibold">Loading today’s priorities and targets…</p>
      <div aria-hidden="true" className="grid gap-4 motion-safe:animate-pulse">
        <div className="h-36 rounded-2xl bg-muted" />
        <div className="grid gap-4 sm:grid-cols-2">
          {[0, 1].map(index => <div key={index} className="h-48 rounded-xl border bg-card" />)}
        </div>
      </div>
    </main>
  );
}
