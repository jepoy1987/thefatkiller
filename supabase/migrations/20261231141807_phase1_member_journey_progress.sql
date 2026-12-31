-- Minimal owner-only educational review state. This does not record health
-- outcomes, eligibility, or treatment progress, nor automatically advance users.
create table public.member_journey_progress (
  user_id uuid not null references auth.users(id) on delete cascade,
  phase text not null check (phase in ('lose', 'transition', 'thrive')),
  step smallint not null check (step between 1 and 4),
  reviewed_at timestamptz not null default now(),
  primary key (user_id, phase, step)
);
alter table public.member_journey_progress enable row level security;
revoke all on public.member_journey_progress from public, anon, authenticated;
grant select, delete on public.member_journey_progress to authenticated;
grant insert (user_id, phase, step) on public.member_journey_progress to authenticated;

create policy journey_progress_select on public.member_journey_progress
  for select to authenticated using ((select auth.uid()) = user_id and (select private.training_entitled()));
create policy journey_progress_insert on public.member_journey_progress
  for insert to authenticated with check ((select auth.uid()) = user_id and (select private.training_entitled()));
create policy journey_progress_delete on public.member_journey_progress
  for delete to authenticated using ((select auth.uid()) = user_id and (select private.training_entitled()));

-- Preserve the existing account deletion lifecycle and its concurrency guard.
create trigger account_mutation_guard before insert or update on public.member_journey_progress
  for each row execute function private.guard_account_mutation();
