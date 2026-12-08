-- 007: the whole notification cycle can run inside Postgres, so in-app notifications do not depend on the Render backend
-- (which sleeps on the free tier) or on an open browser tab.
--
--   next_reminder_occurrence()   the recurrence maths (a port of backend/src/recurrence.js, checked against the same fixture)
--   process_due_reminders()      due reminder rules -> occurrences, repeating reminders advanced to their next time
--   run_notification_cycle()     process_due_reminders + queue_due_occurrences + enqueue_activity_notifications, and marks
--                                inbox rows "no_subscription" when nobody in the workspace has a device registered
--
-- Scheduling it (every minute) is a separate, optional step: database/optional/scheduler-sql.sql (Supabase pg_cron).
-- Sending Web Push still needs a Node process (the backend), which is why delivery to a device is tracked separately.
-- Additive and idempotent. Nothing here is callable by browser users.

create or replace function public.next_reminder_occurrence(p_schedule_local timestamp, p_tz text, p_repeat public.repeat_rule, p_after timestamptz)
returns timestamptz language plpgsql immutable as $$
declare
  d0   date := p_schedule_local::date;
  t    time := p_schedule_local::time;
  dw   date := p_schedule_local::date;
  days numeric;
  est  numeric;
  n    integer;
  stop integer;
  d    date;
  cand timestamptz;
  off  integer;
  p    integer;
begin
  if p_repeat = 'none' then
    cand := (d0 + t) at time zone p_tz;
    return case when cand > p_after then cand else null end;
  end if;
  if p_repeat = 'weekdays' then
    while extract(dow from dw) in (0, 6) loop dw := dw + 1; end loop;
  end if;
  -- A safe under-estimate of how many occurrences happened before p_after (never skips a valid occurrence).
  days := extract(epoch from (p_after - (d0::timestamp at time zone 'UTC'))) / 86400.0;
  est := case p_repeat when 'daily' then days - 2 when 'weekly' then days / 7 - 2 when 'monthly' then days / 31 - 2 when 'weekdays' then days * 5 / 7 - 3 else 0 end;
  n := greatest(0, floor(est))::integer;
  stop := n + 4000;
  while n < stop loop
    d := case p_repeat
      when 'daily'   then d0 + n
      when 'weekly'  then d0 + 7 * n
      when 'monthly' then (d0 + make_interval(months => n))::date
      else null end;
    if p_repeat = 'weekdays' then
      off := extract(dow from dw)::integer - 1;
      p := off + n;
      d := dw + (floor(p / 5.0)::integer * 7 + (p % 5) - off);
    end if;
    cand := (d + t) at time zone p_tz;
    if cand > p_after then return cand; end if;
    n := n + 1;
  end loop;
  return null;
end $$;

create or replace function public.process_due_reminders(p_now timestamptz default now(), p_batch integer default 100)
returns integer language plpgsql as $$
declare
  r   record;
  n   integer := 0;
  nxt timestamptz;
begin
  for r in
    select id, workspace_id, next_fire_at, version, repeat, schedule_local, timezone
    from public.reminders
    where enabled and next_fire_at <= p_now
    order by next_fire_at limit p_batch
    for update skip locked
  loop
    -- One occurrence per (reminder, scheduled time): running this twice, or from two schedulers, cannot duplicate it.
    insert into public.reminder_occurrences (workspace_id, reminder_id, scheduled_at, rule_version)
    values (r.workspace_id, r.id, r.next_fire_at, r.version)
    on conflict (reminder_id, scheduled_at) do nothing;
    if r.repeat = 'none' then
      update public.reminders set next_fire_at = null, fired_once = true where id = r.id;
    else
      -- Strictly after now: occurrences missed during an outage are not replayed one by one; the stale rule in
      -- queue_due_occurrences marks anything more than 24 hours late as missed instead of alarming the user.
      nxt := public.next_reminder_occurrence(r.schedule_local, r.timezone, r.repeat, greatest(p_now, r.next_fire_at));
      update public.reminders set next_fire_at = nxt where id = r.id;
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;

create or replace function public.run_notification_cycle(p_now timestamptz default now())
returns jsonb language plpgsql as $$
declare
  a integer; b integer; c integer; d integer;
begin
  a := public.process_due_reminders(p_now);
  b := public.queue_due_occurrences(p_now);
  c := public.enqueue_activity_notifications(p_now);
  -- Honest device state: with no registered device in the workspace there is nothing to send, so say so now instead of
  -- leaving "sending" on screen. (When a device exists the row stays pending until the push worker has tried it.)
  update public.notifications n set push_state = 'no_subscription'
  where n.push_state = 'pending'
    and n.delivered_at >= p_now - interval '1 hour'
    and not exists (select 1 from public.push_subscriptions s join public.workspace_members m on m.user_id = s.user_id where m.workspace_id = n.workspace_id);
  get diagnostics d = row_count;
  return jsonb_build_object('reminders', a, 'queued', b, 'activity', c, 'no_device', d);
end $$;

revoke all on function public.next_reminder_occurrence(timestamp, text, public.repeat_rule, timestamptz) from public, anon, authenticated;
revoke all on function public.process_due_reminders(timestamptz, integer) from public, anon, authenticated;
revoke all on function public.run_notification_cycle(timestamptz) from public, anon, authenticated;
