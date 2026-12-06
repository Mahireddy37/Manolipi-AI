-- STAGING ONLY. Run LAST (after schema.sql and migrations 001-004).
-- "Automatic API access" is off on this project, so no table or function is exposed until it is granted explicitly.
-- Grants mirror what the app needs and what production ends up with after 003/004; RLS stays the row-level gate.
-- Idempotent. Deletes no data and changes no policy.

grant usage on schema public to anon, authenticated;

-- 1. Tables: signed-in users get only the four data verbs (RLS filters rows); anon gets nothing.
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
grant select, insert, update, delete on
  public.profiles, public.user_settings, public.workspaces, public.workspace_members,
  public.folders, public.notes, public.tags, public.note_tags, public.note_blocks,
  public.tasks, public.subtasks, public.task_tags, public.calendar_events,
  public.reminders, public.reminder_occurrences, public.notifications,
  public.ai_messages, public.ai_citations, public.ai_proposals,
  public.ai_conversations, public.push_subscriptions
  to authenticated;
grant select on public.calendar_holidays to authenticated;                    -- system data, read-only
grant select on public.task_overview, public.calendar_items to authenticated; -- security_invoker views: RLS of the base tables applies
revoke truncate, references, trigger on all tables in schema public from authenticated;
revoke all on public._mindflow_migrations from anon, authenticated;
alter table public._mindflow_migrations enable row level security;           -- no policy: invisible to the API, still usable by the admin role

-- 2. Functions: PostgreSQL grants EXECUTE to PUBLIC by default, which includes anon. Close that, then open only what is used.
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function
  public.is_workspace_member(uuid),            -- used inside every RLS policy
  public.is_valid_timezone(text),              -- used inside CHECK constraints
  public.confirm_ai_proposal(uuid),            -- called by the backend with the user's token
  public.cancel_ai_proposal(uuid),
  public.save_note_content, public.search_notes, public.reopen_task, public.snooze_notification,
  public.delete_workspace_data(uuid), public.delete_trashed_notes, public.dashboard_task_counts(uuid)
  to authenticated;
-- materialize_due_reminders / advance_reminder / dispatch_due_occurrences stay server-only (the push worker connects directly).

-- 3. Record what the SQL Editor applied, so `npm run migrate` later skips it instead of re-running.
insert into public._mindflow_migrations (name) values
  ('001_ai_conversations.sql'), ('002_calendar_holidays.sql'), ('003_harden_grants.sql'), ('004_push.sql')
on conflict do nothing;

notify pgrst, 'reload schema';
