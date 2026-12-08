-- 006: real notifications. Additive only (new columns, functions and grants; existing rows are kept).
--
-- The database becomes the authority for notifications:
--   * every due reminder occurrence gets an inbox row (public.notifications) whether or not push works, so history is complete;
--   * tasks that fall due, tasks that become overdue and events about to start also get inbox rows, subject to each user's
--     preferences, computed in each record's own time zone and de-duplicated by `source_key`;
--   * Web Push delivery is tracked per notification (push_state, attempts, back-off, last error);
--   * the service worker reports back with a per-notification receipt token when the device actually received the push
--     (device_receipt = 'shown' when it displayed a system notification, 'app_open' when the app was on screen instead).
--     Acceptance by the push service alone is never recorded as device delivery.

-- 1. Preferences (per user; they follow the account across devices).
alter table public.user_settings
  add column if not exists notify_task_due    boolean not null default true,
  add column if not exists notify_overdue     boolean not null default true,
  add column if not exists notify_events      boolean not null default true,
  add column if not exists event_lead_minutes integer not null default 10;
do $$ begin
  alter table public.user_settings add constraint user_settings_event_lead_range check (event_lead_minutes between 0 and 1440);
exception when duplicate_object then null; end $$;

-- 2. Notification bookkeeping.
alter table public.notifications
  add column if not exists category          text not null default 'reminder',
  add column if not exists source_key        text,
  add column if not exists push_state        text not null default 'not_requested',
  add column if not exists push_attempts     integer not null default 0,
  add column if not exists push_next_at      timestamptz,
  add column if not exists push_error        text,
  add column if not exists receipt_token     uuid not null default gen_random_uuid(),
  add column if not exists device_receipt    text,
  add column if not exists device_receipt_at timestamptz;
update public.notifications set category = case kind when 'test' then 'test' when 'system' then 'system' else 'reminder' end
  where category = 'reminder' and kind <> 'reminder';
do $$ begin
  alter table public.notifications add constraint notifications_category_check
    check (category in ('reminder', 'task_due', 'task_overdue', 'event_start', 'test', 'system'));
  alter table public.notifications add constraint notifications_push_state_check
    check (push_state in ('not_requested', 'pending', 'accepted', 'no_subscription', 'failed'));
  alter table public.notifications add constraint notifications_device_receipt_check
    check (device_receipt is null or device_receipt in ('shown', 'app_open'));
  alter table public.notifications add constraint notifications_push_error_len check (push_error is null or char_length(push_error) <= 200);
  alter table public.notifications add constraint notifications_source_key_len check (source_key is null or char_length(source_key) <= 200);
exception when duplicate_object then null; end $$;
create unique index if not exists notifications_receipt_token_key on public.notifications (receipt_token);
create unique index if not exists notifications_once_per_source on public.notifications (workspace_id, source_key) where source_key is not null;
create index if not exists notifications_push_due_idx on public.notifications (push_next_at) where push_state = 'pending';

-- Clients read their inbox and may mark items seen, dismissed or snoozed. Only the server creates notifications or changes
-- delivery fields (a client could otherwise queue pushes or fake a receipt).
revoke insert, update on public.notifications from authenticated;
grant update (seen_at, state, dismissed_at, snooze_until) on public.notifications to authenticated;

-- 3. Reminder schedule ownership. next_fire_at / fired_once are advanced by the server worker. A client upload that leaves the
--    schedule itself unchanged (same time, zone, repeat rule and on/off state) must not move them back, or a reminder that
--    already fired would fire again. A real schedule change from the client still sets them.
create or replace function public.reminders_before_write() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' and new.next_fire_at is null and not new.fired_once then
    new.next_fire_at := new.schedule_local at time zone new.timezone;     -- first occurrence; the API advances repeats
  end if;
  if tg_op = 'UPDATE' and current_user in ('authenticated', 'anon')
     and (new.schedule_local, new.timezone, new.repeat, new.enabled) is not distinct from (old.schedule_local, old.timezone, old.repeat, old.enabled) then
    new.next_fire_at := old.next_fire_at;
    new.fired_once := old.fired_once;
  end if;
  new.updated_at := now();
  return new;
end $$;

-- 4. Due reminder occurrences -> inbox rows (idempotent: one notification per occurrence and channel).
--    Disabled reminders are cancelled; occurrences more than p_stale late are marked missed instead of alarming the user.
create or replace function public.queue_due_occurrences(p_now timestamptz default now(), p_stale interval default '24 hours', p_batch integer default 200)
returns integer language plpgsql as $$
declare
  o record;
  n integer := 0;
begin
  for o in
    select occ.id, occ.workspace_id, occ.scheduled_at, occ.snooze_parent_id, r.title, r.enabled, r.task_id, r.note_id, r.event_id, r.schedule_local
    from public.reminder_occurrences occ join public.reminders r on r.id = occ.reminder_id
    where occ.state in ('scheduled', 'retrying') and occ.scheduled_at <= p_now
    order by occ.scheduled_at limit p_batch
    for update of occ skip locked
  loop
    if not o.enabled then
      update public.reminder_occurrences set state = 'cancelled', last_error = 'reminder_disabled' where id = o.id;
    elsif p_now - o.scheduled_at > p_stale then
      update public.reminder_occurrences set state = 'missed', last_error = 'stale' where id = o.id;
    else
      insert into public.notifications (workspace_id, occurrence_id, kind, category, channel, title, body, link_path, simulated, push_state, delivered_at)
      values (o.workspace_id, o.id, 'reminder', 'reminder', 'web_push', o.title,
              case when o.snooze_parent_id is null then 'Reminder due' else 'Snoozed reminder' end,
              case when o.task_id is not null then '/tasks/all?task=' || o.task_id
                   when o.note_id is not null then '/notes/' || o.note_id
                   when o.event_id is not null then '/calendar?date=' || to_char(o.schedule_local, 'YYYY-MM-DD')
                   else '/reminders' end,
              false, 'pending', p_now)
      on conflict (occurrence_id, channel) where occurrence_id is not null do nothing;
      update public.reminder_occurrences set state = 'queued' where id = o.id;
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;

-- 5. Activity notifications: task due, task overdue, event starting. One row per source_key, so re-running is harmless and a
--    rescheduled task or event gets a fresh notification for its new time. Only items whose moment fell within p_window before
--    p_now are created, so the first run never floods anyone with old items. Times use each record's own time zone.
--      task with a due time      -> at the due time                 "Task due"
--      task with only a due date -> 09:00 on the due date            "Task due today"
--      task still open the next morning (09:00 the day after)       "Task overdue"
--      timed event               -> event_lead_minutes before start  "Starts in N min"
--      all-day event             -> 09:00 on its first day           "Today"
create or replace function public.enqueue_activity_notifications(p_now timestamptz default now(), p_window interval default '30 minutes')
returns integer language plpgsql as $$
declare
  n integer := 0;
  c integer;
begin
  with prefs as (
    select wm.workspace_id, bool_or(us.notify_task_due) as task_due, bool_or(us.notify_overdue) as overdue,
           bool_or(us.notify_events) as events, coalesce(min(us.event_lead_minutes), 10) as lead
    from public.workspace_members wm join public.user_settings us on us.user_id = wm.user_id group by wm.workspace_id
  ),
  due as (
    select t.workspace_id, t.id, t.title, t.due_date, t.due_time,
           case when t.due_time is not null then (t.due_date + t.due_time) at time zone t.timezone
                else (t.due_date + time '09:00') at time zone t.timezone end as at
    from public.tasks t join prefs p on p.workspace_id = t.workspace_id and p.task_due
    where t.status <> 'completed' and t.due_date between (p_now - interval '2 days')::date and (p_now + interval '2 days')::date
  )
  insert into public.notifications (workspace_id, kind, category, channel, title, body, link_path, simulated, push_state, source_key, delivered_at)
  select workspace_id, 'system', 'task_due', 'web_push', title,
         case when due_time is null then 'Task due today' else 'Task due at ' || to_char(due_time, 'FMHH12:MI AM') end,
         '/tasks/all?task=' || id, false, 'pending', 'task_due:' || id || ':' || to_char(at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI'), p_now
  from due where at <= p_now and at > p_now - p_window
  on conflict (workspace_id, source_key) where source_key is not null do nothing;
  get diagnostics c = row_count; n := n + c;

  with prefs as (
    select wm.workspace_id, bool_or(us.notify_overdue) as overdue
    from public.workspace_members wm join public.user_settings us on us.user_id = wm.user_id group by wm.workspace_id
  ),
  late as (
    select t.workspace_id, t.id, t.title, t.due_date, ((t.due_date + 1) + time '09:00') at time zone t.timezone as at
    from public.tasks t join prefs p on p.workspace_id = t.workspace_id and p.overdue
    where t.status <> 'completed' and t.due_date between (p_now - interval '3 days')::date and (p_now + interval '1 day')::date
  )
  insert into public.notifications (workspace_id, kind, category, channel, title, body, link_path, simulated, push_state, source_key, delivered_at)
  select workspace_id, 'system', 'task_overdue', 'web_push', title, 'Overdue since ' || to_char(due_date, 'FMDD Mon'),
         '/tasks/all?task=' || id, false, 'pending', 'task_overdue:' || id || ':' || due_date, p_now
  from late where at <= p_now and at > p_now - p_window
  on conflict (workspace_id, source_key) where source_key is not null do nothing;
  get diagnostics c = row_count; n := n + c;

  with prefs as (
    select wm.workspace_id, bool_or(us.notify_events) as events, coalesce(min(us.event_lead_minutes), 10) as lead
    from public.workspace_members wm join public.user_settings us on us.user_id = wm.user_id group by wm.workspace_id
  ),
  ev as (
    select e.workspace_id, e.id, e.title, e.all_day, e.start_date, e.start_time, p.lead,
           case when e.all_day then (e.start_date + time '09:00') at time zone e.timezone
                else ((e.start_date + e.start_time) at time zone e.timezone) - make_interval(mins => p.lead) end as at,
           case when e.all_day then e.start_date::timestamp at time zone e.timezone
                else (e.start_date + e.start_time) at time zone e.timezone end as starts
    from public.calendar_events e join prefs p on p.workspace_id = e.workspace_id and p.events
    where e.start_date between (p_now - interval '2 days')::date and (p_now + interval '2 days')::date
  )
  insert into public.notifications (workspace_id, kind, category, channel, title, body, link_path, simulated, push_state, source_key, delivered_at)
  select workspace_id, 'system', 'event_start', 'web_push', title,
         case when all_day then 'Today (all day)'
              when lead = 0 then 'Starting now · ' || to_char(start_time, 'FMHH12:MI AM')
              else 'Starts in ' || lead || ' min · ' || to_char(start_time, 'FMHH12:MI AM') end,
         '/calendar?date=' || start_date, false, 'pending', 'event_start:' || id || ':' || to_char(starts at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI'), p_now
  from ev where at <= p_now and at > p_now - p_window
  on conflict (workspace_id, source_key) where source_key is not null do nothing;
  get diagnostics c = row_count; n := n + c;
  return n;
end $$;

-- 6. Test notification for the signed-in user (Settings -> Send test notification). At most one per 20 seconds per workspace.
create or replace function public.create_test_notification() returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  ws uuid;
  nid uuid;
begin
  if auth.uid() is null then raise exception 'not signed in' using errcode = '42501'; end if;
  select workspace_id into ws from public.workspace_members where user_id = auth.uid() order by workspace_id limit 1;
  if ws is null then raise exception 'no workspace' using errcode = 'P0002'; end if;
  if exists (select 1 from public.notifications where workspace_id = ws and category = 'test' and delivered_at > now() - interval '20 seconds') then
    raise exception 'Please wait a few seconds before sending another test.' using errcode = 'P0001';
  end if;
  insert into public.notifications (workspace_id, kind, category, channel, title, body, link_path, simulated, push_state)
  values (ws, 'test', 'test', 'web_push', 'Test notification', 'Notifications from Manolipi are working on this device.', '/notifications', false, 'pending')
  returning id into nid;
  return nid;
end $$;
revoke all on function public.create_test_notification() from public, anon;
grant execute on function public.create_test_notification() to authenticated;

-- 7. Device receipt, called by the service worker with the token that arrived inside the encrypted push. The token is unique
--    per notification and only ever sent to the account's own devices, so no sign-in is needed. Only the first receipt counts,
--    except that a later 'shown' upgrades an 'app_open'.
create or replace function public.record_push_receipt(p_token uuid, p_kind text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_kind not in ('shown', 'app_open') then return; end if;
  update public.notifications
     set device_receipt = p_kind, device_receipt_at = now()
   where receipt_token = p_token and (device_receipt is null or (device_receipt = 'app_open' and p_kind = 'shown'));
  if found then
    update public.reminder_occurrences o set state = 'acknowledged'
      from public.notifications n where n.receipt_token = p_token and o.id = n.occurrence_id and o.state <> 'acknowledged';
  end if;
end $$;
revoke all on function public.record_push_receipt(uuid, text) from public;
grant execute on function public.record_push_receipt(uuid, text) to anon, authenticated;

-- The worker-only functions are not for clients.
revoke all on function public.queue_due_occurrences(timestamptz, interval, integer) from public, anon, authenticated;
revoke all on function public.enqueue_activity_notifications(timestamptz, interval) from public, anon, authenticated;
