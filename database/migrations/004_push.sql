-- 004: Web Push for reminders that must arrive while the app tab is closed. Additive only: no existing column or
-- policy changes, nothing is deleted. Run once: `npm --prefix backend run migrate`.
--   push_subscriptions: one row per browser/device a signed-in user opted in on (their own rows only, via RLS).
--   reminder_occurrences: two bookkeeping columns for retry back-off and diagnostics (no user content).

create table if not exists public.push_subscriptions (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references auth.users (id) on delete cascade,
  endpoint        text not null unique check (endpoint ~ '^https://'),
  p256dh          text not null,
  auth            text not null,
  user_agent      text check (user_agent is null or char_length(user_agent) <= 300),
  created_at      timestamptz not null default now(),
  last_success_at timestamptz,
  failure_count   integer not null default 0 check (failure_count >= 0)
);
create index if not exists push_subscriptions_user_idx on public.push_subscriptions (user_id);

alter table public.push_subscriptions enable row level security;
drop policy if exists push_subscriptions_own on public.push_subscriptions;
create policy push_subscriptions_own on public.push_subscriptions for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
grant select, insert, update, delete on public.push_subscriptions to authenticated;

alter table public.reminder_occurrences add column if not exists next_attempt_at timestamptz;
alter table public.reminder_occurrences add column if not exists last_error text check (last_error is null or char_length(last_error) <= 200);

-- Supabase default privileges grant new tables to anon; keep the 003 hardening for this table too.
revoke all on public.push_subscriptions from anon;
revoke truncate, references, trigger on public.push_subscriptions from authenticated;
