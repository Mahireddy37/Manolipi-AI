-- 002: system-provided Indian holidays and festivals (additive). Read-only for app users; written only by
-- `npm --prefix backend run import:holidays` (service role / direct connection, which bypass RLS).

create table if not exists public.calendar_holidays (
  id                  uuid primary key default gen_random_uuid(),
  holiday_date        date not null,                 -- all-day calendar date, no time zone
  year                smallint not null generated always as (extract(year from holiday_date)::smallint) stored,
  name                text not null check (char_length(btrim(name)) between 1 and 200),
  category            text not null check (category in ('public_holiday', 'festival', 'restricted', 'observance')),
  country             text not null default 'IN',
  state               text,                          -- ISO 3166-2 code (e.g. IN-TG); null = nationwide
  description         text,
  translations        jsonb not null default '{}'::jsonb,  -- {"hi": "...", "te": "..."} only where verified
  source_name         text not null,
  source_url          text,
  verification_status text not null default 'third_party' check (verification_status in ('official', 'third_party', 'tentative')),
  dedupe_key          text not null unique,          -- country|state|date|normalised-name: keeps imports idempotent
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
create index if not exists calendar_holidays_lookup_idx on public.calendar_holidays (country, state, holiday_date);
create index if not exists calendar_holidays_year_idx on public.calendar_holidays (year);

alter table public.calendar_holidays enable row level security;
drop policy if exists calendar_holidays_read on public.calendar_holidays;
create policy calendar_holidays_read on public.calendar_holidays for select to authenticated using (true);
-- No insert/update/delete policy and no write grant: system records are read-only for every app user.
revoke all on public.calendar_holidays from anon, authenticated;
grant select on public.calendar_holidays to authenticated;

create or replace trigger calendar_holidays_updated before update on public.calendar_holidays
  for each row execute function public.set_updated_at();
