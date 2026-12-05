-- =====================================================================================
-- MindFlow AI — PostgreSQL schema for what the website (frontend/) stores TODAY.
-- Target: Supabase (PostgreSQL 15+, Supabase Auth). Run in the Supabase SQL editor, or `psql -f`.
-- Features that only exist in the DPR (versions, files, RAG chunks, push devices, outbox, audit)
-- live in database/schema_future.sql so current needs stay separate from future ones.
-- Field-by-field mapping to frontend files: database/DATABASE.md
--
-- Conventions
--   * UUID primary keys; timestamptz for instants; date/time columns for wall-clock values.
--   * Every user-owned row carries workspace_id; RLS lets a user touch only workspaces they belong to.
--   * Credentials/sessions are owned by Supabase Auth (auth.users). Passwords are NEVER stored here.
-- =====================================================================================

create extension if not exists pg_trgm;      -- substring search ("includes") on titles / text, as the UI does

-- ------------------------------------------------------------------ enums
create type public.theme_pref          as enum ('system', 'light', 'dark');
create type public.member_role         as enum ('owner', 'editor', 'viewer');
create type public.task_status         as enum ('backlog', 'in_progress', 'completed');
create type public.task_priority       as enum ('low', 'medium', 'high');
create type public.repeat_rule         as enum ('none', 'daily', 'weekdays', 'weekly', 'monthly');
create type public.delivery_channel    as enum ('in_app', 'web_push');          -- UI: "in_app" / "browser_demo"
create type public.occurrence_state    as enum ('scheduled', 'queued', 'dispatching', 'provider_accepted',
                                                 'acknowledged', 'retrying', 'missed', 'failed', 'cancelled');
create type public.notification_kind   as enum ('reminder', 'test', 'system');
create type public.notification_state  as enum ('delivered', 'snoozed', 'dismissed');
create type public.ai_role             as enum ('user', 'assistant');
create type public.ai_scope            as enum ('workspace', 'note', 'tasks');
create type public.ai_intent           as enum ('create_task', 'create_reminder');
create type public.proposal_status     as enum ('pending', 'confirmed', 'cancelled');

-- ------------------------------------------------------------------ helpers
create or replace function public.set_updated_at() returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- IANA zone names such as "Asia/Calcutta" (what Intl.DateTimeFormat().resolvedOptions().timeZone returns).
create or replace function public.is_valid_timezone(tz text) returns boolean
language sql stable as $$ select exists (select 1 from pg_timezone_names where name = tz) $$;

-- =====================================================================================
-- 1. ACCOUNT, PROFILE, SETTINGS, WORKSPACE
-- =====================================================================================

-- One row per Supabase user. Email and credentials stay in auth.users (never duplicated or hashed here).
create table public.profiles (
  id            uuid primary key references auth.users (id) on delete cascade,
  display_name  text        not null default '' check (char_length(display_name) <= 120),
  timezone      text        not null default 'UTC' check (public.is_valid_timezone(timezone)),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create trigger profiles_updated before update on public.profiles for each row execute function public.set_updated_at();

-- Preferences that follow the user across devices (frontend Settings type, SettingsPage.tsx).
create table public.user_settings (
  user_id            uuid primary key references public.profiles (id) on delete cascade,
  theme              public.theme_pref not null default 'system',
  large_text         boolean not null default false,
  high_contrast      boolean not null default false,
  reduce_motion      boolean not null default false,
  ai_enabled         boolean not null default true,
  ai_cloud_consent   boolean not null default false,   -- explicit opt-in before any cloud model is used
  ai_minimal_context boolean not null default true,
  updated_at         timestamptz not null default now()
);
create trigger user_settings_updated before update on public.user_settings for each row execute function public.set_updated_at();

-- The UI has one implicit workspace; the DPR (Ch.09) keeps workspaces + memberships for later sharing.
create table public.workspaces (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null references auth.users (id) on delete cascade,
  name        text not null default 'My workspace' check (char_length(name) between 1 and 120),
  created_at  timestamptz not null default now()
);
create index workspaces_owner_idx on public.workspaces (owner_id);

create table public.workspace_members (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id      uuid not null references auth.users (id) on delete cascade,
  role         public.member_role not null default 'owner',
  created_at   timestamptz not null default now(),
  primary key (workspace_id, user_id)
);
create index workspace_members_user_idx on public.workspace_members (user_id);

create or replace function public.is_workspace_member(ws uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.workspace_members m where m.workspace_id = ws and m.user_id = (select auth.uid()))
$$;

-- Runs when Supabase Auth creates a user (registration). Creates profile, settings, workspace, membership.
-- Registration form fields name/email/password: Auth keeps email+password; "name" and the browser time zone
-- should be sent as sign-up metadata: signUp({ email, password, options: { data: { name, timezone } } }).
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  ws uuid;
  tz text := coalesce(new.raw_user_meta_data ->> 'timezone', 'UTC');
begin
  if not public.is_valid_timezone(tz) then tz := 'UTC'; end if;
  insert into public.profiles (id, display_name, timezone)
  values (new.id, coalesce(nullif(new.raw_user_meta_data ->> 'name', ''), split_part(coalesce(new.email, ''), '@', 1)), tz);
  insert into public.user_settings (user_id) values (new.id);
  insert into public.workspaces (owner_id) values (new.id) returning id into ws;
  insert into public.workspace_members (workspace_id, user_id, role) values (ws, new.id, 'owner');
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();

-- =====================================================================================
-- 2. FOLDERS, NOTES, TAGS, SEARCH
-- =====================================================================================

create table public.folders (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  parent_id    uuid,
  name         text not null check (char_length(btrim(name)) between 1 and 120),
  created_at   timestamptz not null default now(),
  unique (workspace_id, id),                                               -- target for composite FKs (no cross-workspace links)
  foreign key (workspace_id, parent_id) references public.folders (workspace_id, id) on delete set null (parent_id)
);
create index folders_parent_idx on public.folders (workspace_id, parent_id);

-- Prevent cycles (frontend repository.moveFolder). Walks up from the new parent; reaching the folder itself = cycle.
create or replace function public.folders_prevent_cycle() returns trigger language plpgsql as $$
begin
  if new.parent_id is null then return new; end if;
  if new.parent_id = new.id then raise exception 'A folder cannot be its own parent' using errcode = '23514'; end if;
  if exists (
    with recursive up as (
      select id, parent_id from public.folders where id = new.parent_id
      union all
      select f.id, f.parent_id from public.folders f join up on f.id = up.parent_id
    )
    select 1 from up where id = new.id
  ) then
    raise exception 'A folder cannot be moved into itself or one of its subfolders' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger folders_no_cycle before insert or update of parent_id on public.folders
  for each row execute function public.folders_prevent_cycle();

-- Deleting a folder moves its subfolders and notes up one level (frontend repository.deleteFolder). Runs before the row goes.
create or replace function public.folders_reparent_on_delete() returns trigger language plpgsql as $$
begin
  update public.folders set parent_id = old.parent_id where parent_id = old.id;
  update public.notes   set folder_id = old.parent_id where folder_id = old.id;
  return old;
end $$;

create table public.notes (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid not null references public.workspaces (id) on delete cascade,
  folder_id     uuid,
  title         text    not null default '' check (char_length(title) <= 500),     -- '' shows as "Untitled"
  content_json  jsonb   not null default '{"type":"doc","content":[{"type":"paragraph"}]}',   -- Tiptap document
  plain_text    text    not null default '',                                       -- searchable projection of content_json
  favorite      boolean not null default false,
  pinned        boolean not null default false,
  ai_excluded   boolean not null default false,                                    -- "Exclude from AI"
  revision      integer not null default 1 check (revision >= 1),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  archived_at   timestamptz,
  deleted_at    timestamptz,                                                       -- trash (soft delete)
  fts           tsvector generated always as (
                  to_tsvector('simple', coalesce(title, '') || ' ' || coalesce(plain_text, ''))) stored,
  unique (workspace_id, id),
  foreign key (workspace_id, folder_id) references public.folders (workspace_id, id) on delete set null (folder_id),
  check (not (pinned and deleted_at is not null))                                  -- trashing unpins (repository.trashNote)
);
create index notes_recent_idx   on public.notes (workspace_id, updated_at desc) where deleted_at is null and archived_at is null;
create index notes_folder_idx   on public.notes (workspace_id, folder_id);
create index notes_trash_idx    on public.notes (workspace_id, deleted_at) where deleted_at is not null;
create index notes_flags_idx    on public.notes (workspace_id) where (favorite or pinned) and deleted_at is null;
create index notes_fts_idx      on public.notes using gin (fts);
create index notes_title_trgm   on public.notes using gin (lower(title) gin_trgm_ops);
create index notes_text_trgm    on public.notes using gin (lower(plain_text) gin_trgm_ops);

create trigger folders_before_delete before delete on public.folders for each row execute function public.folders_reparent_on_delete();

-- Every content change bumps the revision (optimistic locking — see save_note_content below).
create or replace function public.notes_bump_revision() returns trigger language plpgsql as $$
begin
  if new.content_json is distinct from old.content_json then
    new.revision := old.revision + 1;
  else
    new.revision := old.revision;      -- metadata-only edits (title, tags, favorite…) never change the revision
  end if;
  new.updated_at := now();
  if new.deleted_at is not null and old.deleted_at is null then new.pinned := false; end if;
  return new;
end $$;
create trigger notes_revision before update on public.notes for each row execute function public.notes_bump_revision();

create table public.tags (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  name         text not null check (name = lower(btrim(name)) and char_length(name) between 1 and 60),
  created_at   timestamptz not null default now(),
  unique (workspace_id, name),
  unique (workspace_id, id)
);
create index tags_name_trgm on public.tags using gin (name gin_trgm_ops);

create table public.note_tags (
  workspace_id uuid not null,
  note_id      uuid not null,
  tag_id       uuid not null,
  primary key (note_id, tag_id),
  foreign key (workspace_id, note_id) references public.notes (workspace_id, id) on delete cascade,
  foreign key (workspace_id, tag_id)  references public.tags  (workspace_id, id) on delete cascade
);
create index note_tags_tag_idx on public.note_tags (tag_id);

-- Derived index of the editor's identified blocks (Tiptap `blockId`). Rebuilt on every save; NOT authoritative.
-- Lets search deep-link to the matching block and lets tasks/citations resolve their block.
create table public.note_blocks (
  workspace_id uuid not null,
  note_id      uuid not null,
  block_id     text not null,                          -- e.g. "b_r5rw19e0"
  position     integer not null,
  block_type   text not null,                          -- paragraph | heading | taskItem | listItem | codeBlock | blockquote
  text         text not null default '',
  primary key (note_id, block_id),
  foreign key (workspace_id, note_id) references public.notes (workspace_id, id) on delete cascade
);
create index note_blocks_text_trgm on public.note_blocks using gin (lower(text) gin_trgm_ops);

-- Autosave with a revision check. Mirrors repository.saveNoteContent: ok / conflict / missing.
-- p_blocks: [{"block_id":"b_1","position":0,"block_type":"paragraph","text":"…"}, …] produced by the API from content_json.
create or replace function public.save_note_content(
  p_note uuid, p_expected_revision integer, p_content jsonb, p_plain_text text, p_blocks jsonb default '[]'::jsonb
) returns integer language plpgsql as $$
declare
  n public.notes;
begin
  select * into n from public.notes where id = p_note for update;
  if not found then raise exception 'note not found' using errcode = 'P0002'; end if;
  if n.revision <> p_expected_revision then
    raise exception 'revision conflict: expected %, current %', p_expected_revision, n.revision using errcode = '40001';
  end if;
  update public.notes set content_json = p_content, plain_text = p_plain_text where id = p_note returning * into n;
  delete from public.note_blocks where note_id = p_note;
  insert into public.note_blocks (workspace_id, note_id, block_id, position, block_type, text)
    select n.workspace_id, p_note, b.block_id, b.position, b.block_type, coalesce(b.text, '')
    from jsonb_to_recordset(p_blocks) as b(block_id text, position integer, block_type text, text text);
  return n.revision;
end $$;

-- Search used by SearchPage: every term must appear in title, text or a tag. Returns the first matching block for deep links.
create or replace function public.search_notes(p_workspace uuid, p_query text, p_limit integer default 50)
returns table (note_id uuid, title text, tags text[], block_id text, snippet text, matched_in text[], score integer)
language sql stable set search_path = public, pg_catalog as $$
  with terms as (select distinct lower(t) as t from unnest(regexp_split_to_array(btrim(p_query), '\s+')) as t where t <> ''),
  cand as (
    select n.*, coalesce((select array_agg(g.name order by g.name) from note_tags nt join tags g on g.id = nt.tag_id where nt.note_id = n.id), '{}') as tag_names
    from notes n
    where n.workspace_id = p_workspace and n.deleted_at is null and n.archived_at is null
  )
  select c.id, c.title, c.tag_names,
         (select b.block_id from note_blocks b where b.note_id = c.id and exists (select 1 from terms x where lower(b.text) like '%' || x.t || '%') order by b.position limit 1),
         coalesce((select left(b.text, 200) from note_blocks b where b.note_id = c.id and exists (select 1 from terms x where lower(b.text) like '%' || x.t || '%') order by b.position limit 1), left(c.plain_text, 160)),
         array_remove(array[
           case when exists (select 1 from terms x where lower(c.title) like '%' || x.t || '%') then 'title' end,
           case when exists (select 1 from terms x where lower(c.plain_text) like '%' || x.t || '%') then 'content' end,
           case when exists (select 1 from terms x where lower(array_to_string(c.tag_names, ' ')) like '%' || x.t || '%') then 'tags' end], null),
         (case when exists (select 1 from terms x where lower(c.title) like '%' || x.t || '%') then 3 else 0 end)
         + (case when exists (select 1 from terms x where lower(array_to_string(c.tag_names, ' ')) like '%' || x.t || '%') then 2 else 0 end)
         + (case when exists (select 1 from terms x where lower(c.plain_text) like '%' || x.t || '%') then 1 else 0 end)
  from cand c
  where (select count(*) from terms) > 0
    and not exists (select 1 from terms x
                    where lower(c.title) not like '%' || x.t || '%'
                      and lower(c.plain_text) not like '%' || x.t || '%'
                      and lower(array_to_string(c.tag_names, ' ')) not like '%' || x.t || '%')
  order by 7 desc, c.updated_at desc
  limit p_limit
$$;

-- =====================================================================================
-- 3. TASKS, SUBTASKS, CALENDAR EVENTS
-- =====================================================================================

create table public.tasks (
  id              uuid primary key default gen_random_uuid(),
  workspace_id    uuid not null references public.workspaces (id) on delete cascade,
  title           text not null check (char_length(btrim(title)) between 1 and 500),
  description     text not null default '',
  status          public.task_status   not null default 'backlog',
  priority        public.task_priority not null default 'medium',
  due_date        date,                                   -- date-only deadline (all-day semantics)
  due_time        time without time zone,                 -- optional wall-clock time
  timezone        text not null default 'UTC' check (public.is_valid_timezone(timezone)),
  due_at          timestamptz,                            -- CALCULATED by trigger from due_date/due_time/timezone
  note_id         uuid,                                   -- source note (link back)
  source_block_id text,                                   -- Tiptap blockId inside that note
  source_text     text,                                   -- quoted source text shown in the task drawer
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  completed_at    timestamptz,
  unique (workspace_id, id),
  foreign key (workspace_id, note_id) references public.notes (workspace_id, id) on delete set null (note_id),
  check (due_time is null or due_date is not null),
  check ((status = 'completed') = (completed_at is not null))
);
create index tasks_status_due_idx   on public.tasks (workspace_id, status, due_at);
create index tasks_due_date_idx     on public.tasks (workspace_id, due_date) where due_date is not null;
create index tasks_note_idx         on public.tasks (workspace_id, note_id) where note_id is not null;
create index tasks_created_idx      on public.tasks (workspace_id, created_at);

-- Matches frontend selectors.taskDueMs: with a time -> that instant; date only -> end of that day in the task's zone.
create or replace function public.tasks_before_write() returns trigger language plpgsql as $$
begin
  new.due_at := case
    when new.due_date is null then null
    when new.due_time is not null then (new.due_date + new.due_time) at time zone new.timezone
    else ((new.due_date + 1)::timestamp at time zone new.timezone) - interval '1 millisecond'
  end;
  if new.note_id is null then new.source_block_id := null; end if;  -- note permanently deleted: keep quote, drop dangling block
  new.updated_at := now();
  return new;
end $$;
create trigger tasks_write before insert or update on public.tasks for each row execute function public.tasks_before_write();

create table public.subtasks (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  task_id      uuid not null,
  title        text not null check (char_length(btrim(title)) between 1 and 500),
  done         boolean not null default false,
  position     integer not null default 0,
  foreign key (workspace_id, task_id) references public.tasks (workspace_id, id) on delete cascade
);
create index subtasks_task_idx on public.subtasks (task_id, position);

create table public.task_tags (
  workspace_id uuid not null,
  task_id      uuid not null,
  tag_id       uuid not null,
  primary key (task_id, tag_id),
  foreign key (workspace_id, task_id) references public.tasks (workspace_id, id) on delete cascade,
  foreign key (workspace_id, tag_id)  references public.tags  (workspace_id, id) on delete cascade
);
create index task_tags_tag_idx on public.task_tags (tag_id);

create table public.calendar_events (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid not null references public.workspaces (id) on delete cascade,
  title         text not null check (char_length(btrim(title)) between 1 and 500),
  description   text not null default '',
  all_day       boolean not null default false,
  start_date    date not null,
  start_time    time,
  end_date      date not null,
  end_time      time,
  timezone      text not null default 'UTC' check (public.is_valid_timezone(timezone)),
  start_at      timestamptz not null,                     -- CALCULATED by trigger
  end_at        timestamptz not null,                     -- CALCULATED (all-day: start of the day after end_date)
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (workspace_id, id),
  check (end_date >= start_date),
  check ((all_day and start_time is null and end_time is null) or (not all_day and start_time is not null and end_time is not null)),
  check (end_at > start_at)
);
create index events_range_idx on public.calendar_events (workspace_id, start_at, end_at);

-- start_at / end_at are NOT NULL; the trigger fills them before constraints are checked (same rule as selectors.eventStartMs/EndMs).
create or replace function public.events_before_write() returns trigger language plpgsql as $$
begin
  if new.all_day then
    new.start_at := new.start_date::timestamp at time zone new.timezone;
    new.end_at   := (new.end_date + 1)::timestamp at time zone new.timezone;
  else
    new.start_at := (new.start_date + new.start_time) at time zone new.timezone;
    new.end_at   := (new.end_date + new.end_time) at time zone new.timezone;
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger events_write before insert or update on public.calendar_events for each row execute function public.events_before_write();

-- =====================================================================================
-- 4. REMINDERS, OCCURRENCES, NOTIFICATIONS
-- =====================================================================================

-- A reminder is a RULE (schedule + time zone + repeat + channel), not a timer. Occurrences are rows generated from it.
create table public.reminders (
  id               uuid primary key default gen_random_uuid(),
  workspace_id     uuid not null references public.workspaces (id) on delete cascade,
  title            text not null check (char_length(btrim(title)) between 1 and 500),
  task_id          uuid,
  note_id          uuid,
  event_id         uuid,
  schedule_local   timestamp without time zone not null,       -- wall-clock first occurrence, interpreted in `timezone`
  timezone         text not null check (public.is_valid_timezone(timezone)),
  repeat           public.repeat_rule     not null default 'none',
  channel          public.delivery_channel not null default 'in_app',
  enabled          boolean not null default true,
  disabled_by_task boolean not null default false,             -- switched off because its task was completed
  fired_once       boolean not null default false,             -- one-time reminder already fired
  next_fire_at     timestamptz,                                -- CALCULATED next occurrence (app code for recurrence)
  version          integer not null default 1,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (workspace_id, id),
  foreign key (workspace_id, task_id)  references public.tasks (workspace_id, id)           on delete cascade,
  foreign key (workspace_id, note_id)  references public.notes (workspace_id, id)           on delete set null (note_id),
  foreign key (workspace_id, event_id) references public.calendar_events (workspace_id, id) on delete cascade,
  check (num_nonnulls(task_id, note_id, event_id) <= 1)
);
create index reminders_due_idx  on public.reminders (next_fire_at) where enabled and next_fire_at is not null;
create index reminders_task_idx on public.reminders (workspace_id, task_id) where task_id is not null;

create or replace function public.reminders_before_write() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' and new.next_fire_at is null and not new.fired_once then
    new.next_fire_at := new.schedule_local at time zone new.timezone;     -- first occurrence; the API advances repeats
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger reminders_write before insert or update on public.reminders for each row execute function public.reminders_before_write();

-- Completing a task pauses its linked reminders; standalone reminders are untouched (frontend repository.setTaskStatus).
create or replace function public.tasks_pause_reminders() returns trigger language plpgsql as $$
begin
  if new.status = 'completed' and old.status <> 'completed' then
    update public.reminders set enabled = false, disabled_by_task = true, version = version + 1
    where task_id = new.id and enabled;
  end if;
  return new;
end $$;
create trigger tasks_complete_pauses_reminders after update of status on public.tasks
  for each row execute function public.tasks_pause_reminders();

-- Reopen a task. p_restore_reminders = the user's answer to "Restore this task's reminders?".
-- Repeating reminders must have next_fire_at recomputed by application code after a restore (returned ids).
create or replace function public.reopen_task(p_task uuid, p_status public.task_status default 'backlog', p_restore_reminders boolean default false)
returns setof uuid language plpgsql as $$
begin
  if p_status = 'completed' then raise exception 'use a non-completed status to reopen'; end if;
  update public.tasks set status = p_status, completed_at = null where id = p_task and status = 'completed';
  if p_restore_reminders then
    return query
      update public.reminders set enabled = true, disabled_by_task = false, version = version + 1
      where task_id = p_task and disabled_by_task returning id;
  else
    update public.reminders set disabled_by_task = false where task_id = p_task and disabled_by_task;
  end if;
end $$;

-- One row per logical firing of a reminder (including a snoozed re-fire, linked through snooze_parent_id).
create table public.reminder_occurrences (
  id               uuid primary key default gen_random_uuid(),
  workspace_id     uuid not null,
  reminder_id      uuid not null,
  scheduled_at     timestamptz not null,
  rule_version     integer not null,
  state            public.occurrence_state not null default 'scheduled',
  attempt_count    integer not null default 0 check (attempt_count >= 0),
  snooze_parent_id uuid references public.reminder_occurrences (id) on delete set null,
  created_at       timestamptz not null default now(),
  unique (reminder_id, scheduled_at),                       -- the same instant can never be materialised twice
  unique (workspace_id, id),
  foreign key (workspace_id, reminder_id) references public.reminders (workspace_id, id) on delete cascade
);
create index occurrences_due_idx on public.reminder_occurrences (scheduled_at) where state in ('scheduled', 'retrying');

-- What the user sees in the inbox. occurrence_id is NULL for local test / system messages.
create table public.notifications (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid not null references public.workspaces (id) on delete cascade,
  occurrence_id uuid,
  kind          public.notification_kind  not null default 'reminder',
  channel       public.delivery_channel   not null default 'in_app',
  title         text not null,
  body          text not null default '',
  link_path     text,                                          -- app route to open, e.g. /tasks/all?task=…
  state         public.notification_state not null default 'delivered',
  snooze_until  timestamptz,
  simulated     boolean not null default true,                 -- true while there is no real push provider
  provider_ref  text,                                          -- provider message id once real delivery exists
  delivered_at  timestamptz not null default now(),            -- "accepted for delivery"
  seen_at       timestamptz,                                   -- "seen by the user" is tracked separately
  dismissed_at  timestamptz,
  foreign key (workspace_id, occurrence_id) references public.reminder_occurrences (workspace_id, id) on delete cascade,
  check ((state = 'snoozed') = (snooze_until is not null)),
  check ((state = 'dismissed') = (dismissed_at is not null)),
  check (kind <> 'reminder' or occurrence_id is not null)
);
-- A retry can never create a second notification for the same occurrence and channel.
create unique index notifications_once_per_occurrence on public.notifications (occurrence_id, channel) where occurrence_id is not null;
create index notifications_inbox_idx  on public.notifications (workspace_id, delivered_at desc) where state <> 'dismissed';
create index notifications_unseen_idx on public.notifications (workspace_id) where seen_at is null and state = 'delivered';

-- Step 1 (worker): turn due reminder rules into occurrences. SKIP LOCKED lets several workers run safely.
-- Claimed rows get next_fire_at = NULL; application code then calls advance_reminder() with the next instant (recurrence maths
-- live in code, DPR Ch.05). One-time reminders are marked fired_once. Returns the new occurrences.
create or replace function public.materialize_due_reminders(p_batch integer default 100)
returns setof public.reminder_occurrences language sql as $$
  with due as (
    select id, workspace_id, next_fire_at, version from public.reminders
    where enabled and next_fire_at <= now()
    order by next_fire_at limit p_batch for update skip locked
  ),
  upd as (
    update public.reminders r set next_fire_at = null, fired_once = case when r.repeat = 'none' then true else r.fired_once end
    from due where r.id = due.id returning r.id
  )
  insert into public.reminder_occurrences (workspace_id, reminder_id, scheduled_at, rule_version)
  select due.workspace_id, due.id, due.next_fire_at, due.version from due join upd on upd.id = due.id
  on conflict (reminder_id, scheduled_at) do nothing
  returning *
$$;

create or replace function public.advance_reminder(p_reminder uuid, p_next timestamptz) returns void language sql as $$
  update public.reminders set next_fire_at = p_next where id = p_reminder and enabled
$$;

-- Step 2 (worker): deliver due occurrences (including snoozed ones) into the inbox. Idempotent thanks to the unique index.
create or replace function public.dispatch_due_occurrences(p_batch integer default 100)
returns integer language plpgsql as $$
declare
  done integer := 0;
  o record;
begin
  for o in
    select occ.*, r.title, r.channel,
           case when r.task_id is not null then '/tasks/all?task=' || r.task_id
                when r.note_id is not null then '/notes/' || r.note_id
                else '/reminders' end as link
    from public.reminder_occurrences occ join public.reminders r on r.id = occ.reminder_id
    where occ.state in ('scheduled', 'retrying') and occ.scheduled_at <= now()
    order by occ.scheduled_at limit p_batch for update of occ skip locked
  loop
    insert into public.notifications (workspace_id, occurrence_id, kind, channel, title, body, link_path)
    values (o.workspace_id, o.id, 'reminder', o.channel, o.title,
            case when o.snooze_parent_id is null then 'Reminder due' else 'Snoozed reminder' end, o.link)
    on conflict (occurrence_id, channel) where occurrence_id is not null do nothing;
    update public.reminder_occurrences set state = 'provider_accepted', attempt_count = attempt_count + 1 where id = o.id;
    done := done + 1;
  end loop;
  return done;
end $$;

-- Snooze: the notification becomes 'snoozed' and a linked one-off occurrence is created; the reminder's base schedule is unchanged.
create or replace function public.snooze_notification(p_notification uuid, p_minutes integer) returns uuid
language plpgsql as $$
declare
  n public.notifications;
  o public.reminder_occurrences;
  new_occ uuid;
begin
  select * into n from public.notifications where id = p_notification for update;
  if not found then raise exception 'notification not found' using errcode = 'P0002'; end if;
  if n.occurrence_id is null then raise exception 'only reminder notifications can be snoozed'; end if;
  if n.state <> 'delivered' then raise exception 'notification is %', n.state; end if;
  select * into o from public.reminder_occurrences where id = n.occurrence_id;
  update public.notifications set state = 'snoozed', snooze_until = now() + make_interval(mins => p_minutes),
                                   seen_at = coalesce(seen_at, now()) where id = n.id;
  insert into public.reminder_occurrences (workspace_id, reminder_id, scheduled_at, rule_version, snooze_parent_id)
  values (o.workspace_id, o.reminder_id, now() + make_interval(mins => p_minutes), o.rule_version, o.id)
  returning id into new_occ;
  return new_occ;
end $$;

-- =====================================================================================
-- 5. AI ASSISTANT (chat, citations, proposals)
-- =====================================================================================

create table public.ai_messages (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid not null references public.workspaces (id) on delete cascade,
  user_id       uuid not null references auth.users (id) on delete cascade,
  role          public.ai_role not null,
  body          text not null,
  scope         public.ai_scope not null default 'workspace',
  scope_note_id uuid,
  simulated     boolean not null default false,               -- true for the demo rule engine ("Simulated" badge)
  created_at    timestamptz not null default now(),
  unique (workspace_id, id),
  foreign key (workspace_id, scope_note_id) references public.notes (workspace_id, id) on delete set null (scope_note_id)
);
create index ai_messages_ws_idx on public.ai_messages (workspace_id, created_at);

create table public.ai_citations (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid not null,
  message_id    uuid not null,
  position      integer not null,                             -- [1], [2], …
  note_id       uuid,
  block_id      text,
  title_snapshot text not null,                               -- kept readable even if the note is later deleted
  snippet       text not null,
  foreign key (workspace_id, message_id) references public.ai_messages (workspace_id, id) on delete cascade,
  foreign key (workspace_id, note_id)    references public.notes (workspace_id, id) on delete set null (note_id),
  unique (message_id, position)
);

-- A proposal never changes the workspace by itself. Confirming creates exactly one task or reminder (see confirm_ai_proposal).
create table public.ai_proposals (
  id              uuid primary key default gen_random_uuid(),
  workspace_id    uuid not null,
  message_id      uuid not null,
  position        integer not null default 0,
  intent          public.ai_intent not null,
  title           text not null check (char_length(btrim(title)) between 1 and 500),
  proposed_date   date,                                       -- NULL when the user gave none: dates are never invented
  proposed_time   time,
  needs_meridiem  boolean not null default false,             -- "tomorrow at 10": AM or PM must be chosen first
  repeat          public.repeat_rule not null default 'none',
  priority        public.task_priority not null default 'medium',
  timezone        text not null check (public.is_valid_timezone(timezone)),
  note_id         uuid,
  source_block_id text,
  status          public.proposal_status not null default 'pending',
  idempotency_key uuid not null default gen_random_uuid(),    -- client may send its own to make a retried request safe
  approved_at     timestamptz,
  cancelled_at    timestamptz,
  created_task_id     uuid,
  created_reminder_id uuid,
  created_at      timestamptz not null default now(),
  unique (workspace_id, id),
  unique (workspace_id, idempotency_key),
  unique (created_task_id),                                   -- a task/reminder can be the product of at most one proposal
  unique (created_reminder_id),
  foreign key (workspace_id, message_id)          references public.ai_messages (workspace_id, id) on delete cascade,
  foreign key (workspace_id, note_id)             references public.notes (workspace_id, id) on delete set null (note_id),
  foreign key (workspace_id, created_task_id)     references public.tasks (workspace_id, id) on delete set null (created_task_id),
  foreign key (workspace_id, created_reminder_id) references public.reminders (workspace_id, id) on delete set null (created_reminder_id),
  check (status <> 'confirmed' or approved_at is not null),
  check (status <> 'cancelled' or cancelled_at is not null),
  check (num_nonnulls(created_task_id, created_reminder_id) <= 1),
  check (status <> 'pending' or num_nonnulls(created_task_id, created_reminder_id) = 0)
);
create index ai_proposals_msg_idx on public.ai_proposals (message_id, position);
create index ai_proposals_pending_idx on public.ai_proposals (workspace_id) where status = 'pending';

-- Confirm exactly once. The row lock serialises two clicks: the second call sees status='confirmed' and simply
-- returns the entity the first call created. Edits made in the preview are stored on the proposal BEFORE this call.
create or replace function public.confirm_ai_proposal(p_proposal uuid)
returns table (task_id uuid, reminder_id uuid, already_confirmed boolean)
language plpgsql as $$
declare
  p public.ai_proposals;
  new_task uuid;
  new_rem  uuid;
begin
  select * into p from public.ai_proposals where id = p_proposal for update;
  if not found then raise exception 'proposal not found' using errcode = 'P0002'; end if;
  if p.status = 'confirmed' then
    return query select p.created_task_id, p.created_reminder_id, true; return;
  end if;
  if p.status = 'cancelled' then raise exception 'proposal was cancelled'; end if;
  if p.needs_meridiem then raise exception 'choose AM or PM before confirming'; end if;

  if p.intent = 'create_task' then
    insert into public.tasks (workspace_id, title, priority, due_date, due_time, timezone, note_id, source_block_id)
    values (p.workspace_id, p.title, p.priority, p.proposed_date, case when p.proposed_date is null then null else p.proposed_time end,
            p.timezone, p.note_id, p.source_block_id)
    returning id into new_task;
  else
    if p.proposed_date is null or p.proposed_time is null then raise exception 'a reminder needs a date and a time'; end if;
    insert into public.reminders (workspace_id, title, note_id, schedule_local, timezone, repeat)
    values (p.workspace_id, p.title, p.note_id, p.proposed_date + p.proposed_time, p.timezone, p.repeat)
    returning id into new_rem;
  end if;
  update public.ai_proposals set status = 'confirmed', approved_at = now(), created_task_id = new_task, created_reminder_id = new_rem
  where id = p.id;
  return query select new_task, new_rem, false;
end $$;

-- Cancel leaves the workspace untouched. Cancelling an already-confirmed proposal is rejected.
create or replace function public.cancel_ai_proposal(p_proposal uuid) returns void language plpgsql as $$
begin
  update public.ai_proposals set status = 'cancelled', cancelled_at = now() where id = p_proposal and status = 'pending';
  if not found and not exists (select 1 from public.ai_proposals where id = p_proposal and status = 'cancelled') then
    raise exception 'proposal is not pending';
  end if;
end $$;

-- =====================================================================================
-- 6. DATA MANAGEMENT
-- =====================================================================================

-- "Delete all workspace data" (Settings): empties content but keeps the account, profile, settings and workspace.
create or replace function public.delete_workspace_data(p_workspace uuid) returns void language plpgsql as $$
begin
  if not exists (select 1 from public.workspaces w where w.id = p_workspace and w.owner_id = (select auth.uid())) then
    raise exception 'only the workspace owner can delete its data' using errcode = '42501';
  end if;
  delete from public.ai_messages     where workspace_id = p_workspace;   -- cascades citations, proposals
  delete from public.notifications   where workspace_id = p_workspace;
  delete from public.reminders       where workspace_id = p_workspace;   -- cascades occurrences
  delete from public.calendar_events where workspace_id = p_workspace;
  delete from public.tasks           where workspace_id = p_workspace;   -- cascades subtasks, task_tags
  delete from public.notes           where workspace_id = p_workspace;   -- cascades note_tags, note_blocks
  update public.folders set parent_id = null where workspace_id = p_workspace;   -- flatten first: the reparent trigger must not touch rows this statement deletes
  delete from public.folders         where workspace_id = p_workspace;
  delete from public.tags           where workspace_id = p_workspace;
end $$;

-- "Delete permanently" / "Empty trash": only notes already in the trash may be hard-deleted.
create or replace function public.delete_trashed_notes(p_workspace uuid, p_ids uuid[] default null) returns integer
language plpgsql as $$
declare n integer;
begin
  delete from public.notes where workspace_id = p_workspace and deleted_at is not null and (p_ids is null or id = any (p_ids));
  get diagnostics n = row_count;
  return n;
end $$;

-- =====================================================================================
-- 7. READ MODELS (dashboard, calendar, tasks list) — all read the same tables
-- =====================================================================================

-- Overdue is DERIVED from due_at; the stored status is never overwritten.
create view public.task_overview with (security_invoker = true) as
select t.*,
       (t.status <> 'completed' and t.due_at is not null and t.due_at < now()) as is_overdue,
       (select count(*) from public.subtasks s where s.task_id = t.id) as subtask_total,
       (select count(*) from public.subtasks s where s.task_id = t.id and s.done) as subtask_done,
       coalesce((select array_agg(g.name order by g.name) from public.task_tags tt join public.tags g on g.id = tt.tag_id where tt.task_id = t.id), '{}') as tag_names
from public.tasks t;

-- Dashboard "Progress" tile: open / completed / overdue, plus the 30-day created-task cohort completion rate (numerator and
-- denominator returned; rate is NULL for an empty cohort -> UI shows "not applicable").
create or replace function public.dashboard_task_counts(p_workspace uuid)
returns table (open_count bigint, completed_count bigint, overdue_count bigint, cohort_done bigint, cohort_total bigint, completion_rate integer)
language sql stable as $$
  select count(*) filter (where status <> 'completed'),
         count(*) filter (where status = 'completed'),
         count(*) filter (where status <> 'completed' and due_at < now()),
         count(*) filter (where created_at >= now() - interval '30 days' and status = 'completed'),
         count(*) filter (where created_at >= now() - interval '30 days'),
         case when count(*) filter (where created_at >= now() - interval '30 days') = 0 then null
              else round(100.0 * count(*) filter (where created_at >= now() - interval '30 days' and status = 'completed')
                         / count(*) filter (where created_at >= now() - interval '30 days'))::integer end
  from public.tasks where workspace_id = p_workspace
$$;

-- Calendar + dashboard agenda: events, dated tasks and the next occurrence of enabled reminders — read from the SAME rows.
-- (Future occurrences of a repeating reminder are expanded in application code, as the frontend does.)
create view public.calendar_items with (security_invoker = true) as
select e.workspace_id, 'event'::text as kind, e.id as item_id, e.title, e.all_day, e.start_at as starts_at, e.end_at as ends_at,
       e.start_date as local_date, e.start_time as local_time, e.timezone, false as done
from public.calendar_events e
union all
select t.workspace_id, 'task', t.id, t.title, (t.due_time is null), t.due_at, t.due_at, t.due_date, t.due_time, t.timezone, (t.status = 'completed')
from public.tasks t where t.due_date is not null
union all
select r.workspace_id, 'reminder', r.id, r.title, false, r.next_fire_at, r.next_fire_at,
       (r.next_fire_at at time zone r.timezone)::date, (r.next_fire_at at time zone r.timezone)::time, r.timezone, false
from public.reminders r where r.enabled and r.next_fire_at is not null;

-- =====================================================================================
-- 8. ROW LEVEL SECURITY
-- =====================================================================================

alter table public.profiles          enable row level security;
alter table public.user_settings     enable row level security;
alter table public.workspaces        enable row level security;
alter table public.workspace_members enable row level security;

create policy profiles_own        on public.profiles      for all to authenticated using (id = (select auth.uid()))      with check (id = (select auth.uid()));
create policy settings_own        on public.user_settings for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy workspaces_select   on public.workspaces    for select to authenticated using (public.is_workspace_member(id));
create policy workspaces_update   on public.workspaces    for update to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy members_select      on public.workspace_members for select to authenticated using (user_id = (select auth.uid()) or public.is_workspace_member(workspace_id));

do $$
declare t text;
begin
  foreach t in array array['folders','notes','tags','note_tags','note_blocks','tasks','subtasks','task_tags','calendar_events',
                           'reminders','reminder_occurrences','notifications','ai_messages','ai_citations','ai_proposals']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I for all to authenticated using (public.is_workspace_member(workspace_id)) with check (public.is_workspace_member(workspace_id))',
                   t || '_workspace_members', t);
  end loop;
end $$;
