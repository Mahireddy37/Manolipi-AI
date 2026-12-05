-- Behaviour tests for schema.sql. Run after tests/supabase_stub.sql + schema.sql on a DISPOSABLE database.
-- Each block raises on failure; a final NOTICE lists passed checks. Everything is rolled back at the end.
\set ON_ERROR_STOP on
begin;

create temp table _results (name text);
grant all on _results to public;

do $$
declare
  u uuid := gen_random_uuid(); u2 uuid := gen_random_uuid();
  ws uuid; ws2 uuid;
  f1 uuid; f2 uuid; f3 uuid;
  n1 uuid; n2 uuid; t1 uuid; t2 uuid; r1 uuid; occ uuid; occ2 uuid; notif uuid;
  m1 uuid; p1 uuid; res record; res2 record; rev int; cnt int; due timestamptz; ok boolean;
begin
  -- 1. signup trigger builds profile, settings, workspace, membership --------------------------------------------------
  insert into auth.users (id, email, raw_user_meta_data) values (u, 'a@example.com', '{"name":"Asha","timezone":"Asia/Kolkata"}');
  insert into auth.users (id, email) values (u2, 'b@example.com');
  select id into ws from workspaces where owner_id = u;
  select id into ws2 from workspaces where owner_id = u2;
  assert (select display_name from profiles where id = u) = 'Asha', 'profile name';
  assert (select timezone from profiles where id = u) = 'Asia/Kolkata', 'profile timezone';
  assert (select timezone from profiles where id = u2) = 'UTC', 'default timezone';
  assert exists (select 1 from user_settings where user_id = u and ai_cloud_consent = false), 'settings defaults';
  assert exists (select 1 from workspace_members where workspace_id = ws and user_id = u and role = 'owner'), 'membership';
  assert not exists (select 1 from information_schema.columns where table_schema = 'public' and column_name ilike '%password%'), 'no password column anywhere';
  insert into _results values ('signup creates profile/settings/workspace/membership; no password columns');

  -- 2. folders: cycle prevention, reparent on delete -------------------------------------------------------------------
  insert into folders (workspace_id, name) values (ws, 'Work') returning id into f1;
  insert into folders (workspace_id, name, parent_id) values (ws, 'Projects', f1) returning id into f2;
  insert into folders (workspace_id, name, parent_id) values (ws, 'Alpha', f2) returning id into f3;
  begin update folders set parent_id = f3 where id = f1; ok := false;
  exception when check_violation then ok := true; end;
  assert ok, 'cycle must be rejected';
  begin update folders set parent_id = id where id = f1; ok := false;
  exception when check_violation then ok := true; end;
  assert ok, 'self-parent must be rejected';
  insert into notes (workspace_id, folder_id, title) values (ws, f2, 'In projects') returning id into n2;
  delete from folders where id = f2;
  assert (select parent_id from folders where id = f3) = f1, 'subfolder moves up one level';
  assert (select folder_id from notes where id = n2) = f1, 'note moves up one level';
  insert into _results values ('folder cycle/self-parent rejected; deleting a folder reparents subfolders and notes');

  -- 3. notes: revision lock, blocks, search ----------------------------------------------------------------------------
  insert into notes (workspace_id, title) values (ws, 'Sprint plan') returning id into n1;
  select revision into rev from notes where id = n1;
  assert rev = 1, 'new note revision 1';
  update notes set favorite = true where id = n1;
  assert (select revision from notes where id = n1) = 1, 'metadata edit keeps revision';
  perform save_note_content(n1, 1, '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Submit API report on Friday"}]}]}'::jsonb,
          'Submit API report on Friday', '[{"block_id":"b_1","position":0,"block_type":"paragraph","text":"Submit API report on Friday"}]'::jsonb);
  assert (select revision from notes where id = n1) = 2, 'content edit bumps revision';
  begin perform save_note_content(n1, 1, '{}'::jsonb, '', '[]'::jsonb); ok := false;
  exception when serialization_failure then ok := true; end;
  assert ok, 'stale revision must conflict';
  assert (select count(*) from note_blocks where note_id = n1) = 1, 'blocks rebuilt';
  insert into tags (workspace_id, name) values (ws, 'api') returning id into t1;
  insert into note_tags values (ws, n1, t1);
  select * into res from search_notes(ws, 'api friday') limit 1;
  assert res.note_id = n1 and res.block_id = 'b_1', 'search finds note and block';
  assert 'content' = any (res.matched_in) and 'tags' = any (res.matched_in), 'matched_in';
  assert (select count(*) from search_notes(ws, 'api zebra')) = 0, 'all terms must match';
  assert (select count(*) from search_notes(ws2, 'api')) = 0, 'search is workspace scoped';
  update notes set deleted_at = now() where id = n1;
  assert (select count(*) from search_notes(ws, 'api')) = 0, 'trashed notes are not searchable';
  assert (select pinned from notes where id = n1) = false, 'trash unpins';
  update notes set deleted_at = null where id = n1;
  begin insert into tags (workspace_id, name) values (ws, 'API'); ok := false;
  exception when check_violation then ok := true; end;
  assert ok, 'tag names are normalised lowercase';
  insert into _results values ('revision lock, block index, search (all-terms, scoped, excludes trash), tag normalisation');

  -- 4. tasks: derived due_at, completed_at rule, overdue, note delete unlinks ------------------------------------------
  insert into tasks (workspace_id, title, due_date, due_time, timezone, note_id, source_block_id, source_text)
    values (ws, 'Submit API report', '2026-12-04', '10:00', 'Asia/Kolkata', n1, 'b_1', 'Submit API report on Friday') returning id into t1;
  assert (select due_at from tasks where id = t1) = '2026-12-04T04:30:00Z', 'due_at from wall clock + zone';
  insert into tasks (workspace_id, title, due_date, timezone) values (ws, 'All day', '2026-12-04', 'Asia/Kolkata') returning id into t2;
  assert (select due_at from tasks where id = t2) = '2026-12-04T18:29:59.999Z', 'date-only task is due at end of local day';
  begin insert into tasks (workspace_id, title, status) values (ws, 'x', 'completed'); ok := false;
  exception when check_violation then ok := true; end;
  assert ok, 'completed requires completed_at';
  insert into tasks (workspace_id, title, due_date, timezone) values (ws, 'Old', current_date - 3, 'UTC');
  select overdue_count, open_count into res from dashboard_task_counts(ws);
  assert res.overdue_count = 1, 'overdue derived (only the old open task; others are in the future)';
  assert (select is_overdue from task_overview where title = 'Old') and not (select is_overdue from task_overview where id = t1), 'view derives overdue';
  insert into _results values ('task due_at derived by trigger; overdue/counts derived; completed_at constraint');

  -- 5. reminders: rule -> occurrence -> notification, uniqueness, snooze, pause on complete ----------------------------
  insert into reminders (workspace_id, title, task_id, schedule_local, timezone)
    values (ws, 'Submit API report', t1, '2020-01-01 09:00', 'Asia/Kolkata') returning id into r1;
  assert (select next_fire_at from reminders where id = r1) = '2020-01-01T03:30:00Z', 'next_fire_at computed';
  select count(*) into cnt from materialize_due_reminders();
  assert cnt = 1, 'one occurrence materialised';
  assert (select fired_once from reminders where id = r1), 'one-time reminder marked fired';
  select count(*) into cnt from materialize_due_reminders();
  assert cnt = 0, 'second run creates nothing';
  select id into occ from reminder_occurrences where reminder_id = r1;
  begin insert into reminder_occurrences (workspace_id, reminder_id, scheduled_at, rule_version)
        select workspace_id, reminder_id, scheduled_at, rule_version from reminder_occurrences where id = occ; ok := false;
  exception when unique_violation then ok := true; end;
  assert ok, 'same reminder + instant cannot repeat';
  assert dispatch_due_occurrences() = 1, 'dispatched';
  assert (select count(*) from notifications where occurrence_id = occ) = 1, 'one notification';
  update reminder_occurrences set state = 'retrying' where id = occ;      -- simulate a retry
  perform dispatch_due_occurrences();
  assert (select count(*) from notifications where occurrence_id = occ) = 1, 'retry does not duplicate notification';
  begin insert into notifications (workspace_id, occurrence_id, channel, title) values (ws, occ, 'in_app', 'dup'); ok := false;
  exception when unique_violation then ok := true; end;
  assert ok, 'unique (occurrence, channel) enforced';
  insert into notifications (workspace_id, occurrence_id, channel, title) values (ws, occ, 'web_push', 'other channel');
  insert into notifications (workspace_id, kind, title) values (ws, 'test', 'T1'), (ws, 'test', 'T2');   -- local tests may repeat
  select id into notif from notifications where occurrence_id = occ and channel = 'in_app';
  occ2 := snooze_notification(notif, 10);
  assert (select state from notifications where id = notif) = 'snoozed', 'snoozed';
  assert (select snooze_parent_id from reminder_occurrences where id = occ2) = occ, 'snooze linked to parent occurrence';
  assert (select schedule_local from reminders where id = r1) = '2020-01-01 09:00', 'rule schedule untouched by snooze';
  begin perform snooze_notification(notif, 5); ok := false; exception when others then ok := true; end;
  assert ok, 'cannot snooze twice';
  -- completing the task pauses its reminder; reopening restores on request
  update reminders set enabled = true, next_fire_at = now() + interval '1 day', fired_once = false where id = r1;
  update tasks set status = 'completed', completed_at = now() where id = t1;
  assert (select enabled is false and disabled_by_task from reminders where id = r1), 'completion pauses linked reminders';
  assert (select count(*) from reopen_task(t1, 'in_progress', true)) = 1, 'reopen restores reminder';
  assert (select enabled from reminders where id = r1), 'reminder enabled again';
  insert into _results values ('occurrence uniqueness, dispatch idempotent on retry, unique (occurrence, channel), snooze, pause/restore');

  -- 6. AI proposals: confirm exactly once ------------------------------------------------------------------------------
  insert into ai_messages (workspace_id, user_id, role, body) values (ws, u, 'assistant', 'found 2') returning id into m1;
  insert into ai_proposals (workspace_id, message_id, intent, title, proposed_date, proposed_time, timezone)
    values (ws, m1, 'create_reminder', 'Stand-up', '2026-12-04', '10:00', 'Asia/Kolkata') returning id into p1;
  select * into res from confirm_ai_proposal(p1);
  select * into res2 from confirm_ai_proposal(p1);    -- second click
  assert res.already_confirmed = false and res2.already_confirmed = true, 'second call flagged as replay';
  assert res.reminder_id = res2.reminder_id, 'same reminder returned';
  assert (select count(*) from reminders where title = 'Stand-up') = 1, 'exactly one reminder created';
  insert into ai_proposals (workspace_id, message_id, intent, title, timezone) values (ws, m1, 'create_task', 'Review SQL joins', 'Asia/Kolkata') returning id into p1;
  perform confirm_ai_proposal(p1); perform confirm_ai_proposal(p1);
  assert (select count(*) from tasks where title = 'Review SQL joins') = 1, 'exactly one task created';
  assert (select due_date from tasks where title = 'Review SQL joins') is null, 'no invented deadline';
  insert into ai_proposals (workspace_id, message_id, intent, title, proposed_date, proposed_time, needs_meridiem, timezone)
    values (ws, m1, 'create_task', 'Ambiguous', '2026-12-04', '10:00', true, 'UTC') returning id into p1;
  begin perform confirm_ai_proposal(p1); ok := false; exception when others then ok := true; end;
  assert ok, 'ambiguous AM/PM must be resolved first';
  perform cancel_ai_proposal(p1);
  begin perform confirm_ai_proposal(p1); ok := false; exception when others then ok := true; end;
  assert ok, 'cancelled proposal cannot be confirmed';
  assert not exists (select 1 from tasks where title = 'Ambiguous'), 'cancel creates nothing';
  insert into _results values ('proposal confirm is idempotent (double click => 1 row); AM/PM guard; cancel creates nothing');

  -- 7. events, cross-workspace integrity, note permanent delete --------------------------------------------------------
  insert into calendar_events (workspace_id, title, all_day, start_date, end_date, timezone) values (ws, 'Offsite', true, '2026-12-10', '2026-12-10', 'UTC');
  assert (select end_at - start_at from calendar_events where title = 'Offsite') = interval '1 day', 'all-day event spans the day';
  begin insert into calendar_events (workspace_id, title, start_date, start_time, end_date, end_time, timezone)
        values (ws, 'Bad', '2026-12-10', '11:00', '2026-12-10', '10:00', 'UTC'); ok := false;
  exception when check_violation then ok := true; end;
  assert ok, 'end must be after start';
  begin insert into tasks (workspace_id, title, note_id) values (ws2, 'cross', n1); ok := false;
  exception when foreign_key_violation then ok := true; end;
  assert ok, 'task cannot link a note from another workspace';
  assert delete_trashed_notes(ws, array[n1]) = 0, 'live notes are not hard-deleted';
  update notes set deleted_at = now() where id = n1;
  assert delete_trashed_notes(ws, array[n1]) = 1, 'trashed note deleted';
  assert (select note_id from tasks where id = t1) is null and (select source_block_id from tasks where id = t1) is null, 'task survives, link cleared';
  assert (select source_text from tasks where id = t1) is not null, 'quoted source text kept';
  insert into _results values ('event constraints, cross-workspace FK blocked, permanent note delete unlinks tasks');

  -- 8. delete workspace data keeps the account -------------------------------------------------------------------------
  perform set_config('request.jwt.claim.sub', u::text, true);
  perform delete_workspace_data(ws);
  assert (select count(*) from tasks where workspace_id = ws) = 0 and (select count(*) from notes where workspace_id = ws) = 0, 'content gone';
  assert exists (select 1 from profiles where id = u) and exists (select 1 from workspaces where id = ws), 'account and workspace remain';
  insert into _results values ('delete_workspace_data clears content, keeps account');

  -- 9. deleting the auth user cascades everything ----------------------------------------------------------------------
  delete from auth.users where id = u;
  assert not exists (select 1 from profiles where id = u) and not exists (select 1 from workspaces where id = ws), 'account deletion cascades';
  insert into _results values ('deleting the auth user removes profile, settings, workspace');
end $$;

-- 10. RLS: another user sees nothing --------------------------------------------------------------------------------
do $$
declare ua uuid := gen_random_uuid(); ub uuid := gen_random_uuid(); wa uuid; cnt int; ok boolean;
begin
  insert into auth.users (id, email) values (ua, 'ra@example.com'), (ub, 'rb@example.com');
  select id into wa from workspaces where owner_id = ua;
  insert into notes (workspace_id, title) values (wa, 'secret');
  grant usage on schema auth to authenticated; grant execute on function auth.uid() to authenticated;
  grant select, insert, update, delete on all tables in schema public to authenticated;
  grant execute on all functions in schema public to authenticated;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub', ub::text, true);
  select count(*) into cnt from notes;
  assert cnt = 0, 'user B must not see user A notes';
  begin insert into notes (workspace_id, title) values (wa, 'intruder'); ok := false;
  exception when insufficient_privilege then ok := true; end;
  assert ok, 'user B cannot write into A workspace';
  perform set_config('request.jwt.claim.sub', ua::text, true);
  select count(*) into cnt from notes;
  assert cnt = 1, 'user A sees own note';
  reset role;
  insert into _results values ('RLS: other users cannot read or write a workspace they do not belong to');
end $$;

select '  PASS  ' || name as result from _results;
rollback;
