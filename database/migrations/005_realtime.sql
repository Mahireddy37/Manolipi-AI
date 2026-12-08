-- 005: real-time change events through Supabase Realtime "broadcast from the database". Additive only.
--
-- After every committed INSERT / UPDATE / DELETE statement on a workspace table, one small message per affected workspace is
-- sent to the private channel `workspace:<workspace id>` (settings and profile changes go to `user:<user id>`). A message holds
-- no record content, only what changed:
--   { t: 'notes', op: 'insert'|'update'|'delete', ids: [uuid...], eid: <event uuid>, o: <client id or null>, at: <timestamp> }
-- The app then reads the records itself through PostgREST, so row-level security still decides what it can see.
-- realtime.send() writes to realtime.messages inside the same transaction, and Realtime only relays committed rows, so a
-- rolled-back write never produces an event. A broadcast failure is swallowed: it can never make a user's write fail.
--
-- Who may listen: the RLS policy at the end lets an authenticated user receive `user:<their id>` and `workspace:<id>` only for
-- workspaces they are a member of. Nobody may send on these channels from a client (no INSERT policy).

create or replace function public.broadcast_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  r      record;
  origin text;
  i      integer;
begin
  -- The writing client's id (x-client-id request header, set by the browser app) lets that client ignore its own echo.
  begin
    origin := left(nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-client-id', 64);
  exception when others then origin := null;
  end;
  for r in execute format(
    'select %1$I::text as k, array_agg(distinct %2$I::text) as ids from changed_rows where %1$I is not null and %2$I is not null group by 1',
    tg_argv[2], tg_argv[1])
  loop
    i := 1;
    while i <= cardinality(r.ids) loop
      begin
        perform realtime.send(
          jsonb_build_object('t', tg_argv[0], 'op', lower(tg_op), 'ids', to_jsonb(r.ids[i:i + 199]),
                             'eid', gen_random_uuid(), 'o', origin, 'at', clock_timestamp()),
          'change', tg_argv[3] || ':' || r.k, true);
      exception when others then null; -- Realtime unavailable: the write itself must still succeed
      end;
      i := i + 200;
    end loop;
  end loop;
  return null;
end $$;
revoke all on function public.broadcast_change() from public, anon, authenticated;

-- (table, logical name, id column, topic key column, topic prefix)
do $$
declare
  spec text[];
  specs text[][] := array[
    array['folders',         'folders',       'id',      'workspace_id', 'workspace'],
    array['notes',           'notes',         'id',      'workspace_id', 'workspace'],
    array['note_tags',       'notes',         'note_id', 'workspace_id', 'workspace'],
    array['tasks',           'tasks',         'id',      'workspace_id', 'workspace'],
    array['subtasks',        'tasks',         'task_id', 'workspace_id', 'workspace'],
    array['task_tags',       'tasks',         'task_id', 'workspace_id', 'workspace'],
    array['calendar_events', 'events',        'id',      'workspace_id', 'workspace'],
    array['reminders',       'reminders',     'id',      'workspace_id', 'workspace'],
    array['notifications',   'notifications', 'id',      'workspace_id', 'workspace'],
    array['user_settings',   'settings',      'user_id', 'user_id',      'user'],
    array['profiles',        'profile',       'id',      'id',           'user']
  ];
  op text;
begin
  foreach spec slice 1 in array specs loop
    foreach op in array array['insert', 'update', 'delete'] loop
      execute format('drop trigger if exists %I on public.%I', spec[1] || '_rt_' || op, spec[1]);
      execute format(
        'create trigger %I after %s on public.%I referencing %s table as changed_rows for each statement execute function public.broadcast_change(%L, %L, %L, %L)',
        spec[1] || '_rt_' || op, op, spec[1], case op when 'delete' then 'old' else 'new' end, spec[2], spec[3], spec[4], spec[5]);
    end loop;
  end loop;
end $$;

-- Listening rights for private channels. Only present on Supabase (the realtime schema); skipped elsewhere.
do $$
begin
  if to_regclass('realtime.messages') is not null then
    execute 'drop policy if exists manolipi_realtime_receive on realtime.messages';
    execute $p$
      create policy manolipi_realtime_receive on realtime.messages for select to authenticated using (
        realtime.messages.extension = 'broadcast' and (
          (select realtime.topic()) = 'user:' || (select auth.uid())::text
          or exists (select 1 from public.workspace_members wm
                     where wm.user_id = (select auth.uid()) and (select realtime.topic()) = 'workspace:' || wm.workspace_id::text)))
    $p$;
  end if;
end $$;
