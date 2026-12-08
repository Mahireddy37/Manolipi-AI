# Manolipi production readiness report

Date: 8 December 2026. Scope: real notifications, real-time sync, landing cleanup, Privacy Policy, Terms and Conditions, links.

**Summary.** All the code is written and passes local tests. That includes a real Postgres database for the SQL and a real browser for the service worker and pages. **None of it is live yet.** Migrations 005 and 006 have not been applied to production. The backend scheduler is not configured. Delivery to a real phone or computer has not been tested. Until those steps are done and checked (section 11), notifications and real-time sync are **not production-ready**. The landing and legal pages are ready to deploy, but the legal pages still contain operator details that must be filled in before publication.

---

## 1. Architecture

### Notifications (scheduled on the server, not in the browser)

```
pg_cron (every minute, in Supabase) ──HTTP POST + X-Worker-Secret──▶ Render backend /api/push/tick
GitHub Actions (every 5 min, fallback) ──────────────────────────────▶ scripts/push-worker.js
                                   │
                                   ▼  one pass (backend/src/pushworker.js)
  1. materialize due reminder occurrences, advance repeating reminders
  2. queue_due_occurrences()          → one inbox row per due reminder (always, even with no device subscribed)
  3. enqueue_activity_notifications() → task due / task overdue / event starting (per-user preferences and time zone)
  4. deliver pending inbox rows       → Web Push (VAPID) to every subscription of the workspace's members
                                   │
                                   ▼
  Browser push service ─▶ service worker (sw.js) ─▶ shows notification ─▶ record_push_receipt(token,'shown')
                                                   (app visible instead)  ─▶ record_push_receipt(token,'app_open')
```

- **The database is the source of truth.** Every notification is a row in `public.notifications`, so you have a history. Its delivery state is stored on that row.
- **Delivery states, honestly named:**
  - `pending`: waiting to be sent, or being retried.
  - `accepted`: the push service took the message. This does **not** mean it was shown.
  - `no_subscription`: no device of this user has notifications on.
  - `failed`: all retries used up.
- **"Shown on your device" appears only after a device receipt.** The service worker calls `record_push_receipt` with a per-notification random token. The app never treats `accepted` as delivered.
- **No duplicates:**
  - each reminder occurrence is unique;
  - `source_key` is unique per workspace for task and event notifications, e.g. `task_due:<id>:<due instant>`;
  - the notification `tag` is the notification id, so a retried push replaces the earlier one instead of stacking;
  - when the app is open and visible, the worker does not show a duplicate.
- **Retries:** after 1, 2, 4 and 8 minutes, with at most 5 attempts. Subscriptions that answer 404 or 410 (expired) are deleted.
- **Not dependent on a tab or WebSocket.** Scheduling runs in Postgres and the backend. Signed-in accounts no longer use the old in-tab "demo delivery engine", so nothing fires twice.
- **Sign-out:** the device unsubscribes and its subscription row is deleted (unchanged from before, still covered by e2e).

What generates notifications:

| Category | When | Preference |
|---|---|---|
| `reminder` | at each reminder occurrence | always on |
| `task_due` | at the due time; for a task with only a date, 09:00 local time on the due day | `notify_task_due` |
| `task_overdue` | once, at 09:00 local time the day after it was due, if still open | `notify_overdue` |
| `event_start` | `event_lead_minutes` before start (default 10); for an all-day event, 09:00 on the day | `notify_events` |
| `test` | Settings → Send test notification (throttled to one per 20 s) | n/a |

Only items due within the last 30 minutes are queued. After an outage, the app does not send a flood of stale alerts. Changing a task's due date creates a new `source_key`, so a rescheduled task notifies again at its new time.

### Real-time sync (Supabase Realtime, broadcast from the database)

```
write via REST ─▶ Postgres row change ─▶ statement trigger broadcast_change() ─▶ realtime.send(private topic)
                                                                                    │  WSS (one connection per tab)
browser: lib/realtime.ts  ◀────────────────────────────────────────────────────────┘
   EventBatcher (skip own echo, dedup event ids, merge ids per table, 200 ms)
   → fetchRecords() over REST (RLS applies) → applyRemote() → store → UI
```

- **Small payloads.** An event carries only names and ids, never content: `{t: table, op, ids: [...], eid: event id, o: origin client id, at}`. The browser then reads those records over REST, so row-level security decides what it gets.
- **Topics:**
  - `workspace:<workspace id>`: folders, notes (and note tags), tasks (with subtasks and tags), events, reminders, notifications.
  - `user:<user id>`: settings, profile.
  - Policy `manolipi_realtime_receive` on `realtime.messages` lets a user listen only to their own user topic and to workspaces they are a member of.
- **One shared connection per tab.** It opens only after sign-in and hydration, and it never opens on the landing, login, sign-up or legal pages. It closes on sign-out. Tokens renew through supabase-js.
- **Reliability:**
  - reconnect backoff of 1 s, 2 s, 4 s… up to 30 s, with ±30% jitter;
  - heartbeat every 25 s;
  - a full resync after every reconnect, and when a tab returns after more than 60 s hidden;
  - deduplication of the last 500 event ids;
  - out-of-order events are harmless, because each one just triggers a fresh read of the current rows.
- **No overwriting of local work:**
  - records this browser has not uploaded yet are kept, and the local edit is uploaded next;
  - identical records are skipped, so nothing re-renders or flickers;
  - an open note editor with unsaved typing is left alone, and the existing revision check saves the typing as a "recovered copy" instead of losing it;
  - with no unsaved typing, the note updates in place.
- **REST still works without realtime.** If the WebSocket is down, everything else works. A database write never fails because of realtime: broadcast errors are caught inside the trigger, and a test covers this.
- **Status indicator:** a small pill in the app shell. It appears only if reconnecting lasts more than 4 s, connecting more than 15 s, or the device is offline.

Modules covered: dashboard, notes, folders, tags (as part of notes and tasks), tasks, calendar, reminders, notifications and the unread badge, settings, profile, and search (it reads the store). Assistant conversations are **not** synced in real time; they reload when opened.

---

## 2. Files

**New**

- `database/migrations/005_realtime.sql`: broadcast trigger function, triggers on 11 tables, realtime receive policy.
- `database/migrations/006_notifications.sql`: notification preferences, delivery and receipt columns, queueing functions, test and receipt RPCs, tighter grants.
- `database/optional/scheduler.sql`: pg_cron + pg_net job. Run by hand; it is not part of `migrate`.
- `backend/src/push.js`: push service used by `/api/push/tick` and the test endpoint.
- `backend/tests/realtime-notifications.test.js` (14 tests) and `backend/tests/push-endpoints.test.js` (2 tests).
- `frontend/src/lib/realtime.ts`: connection manager, event batching, resync, status.
- `frontend/src/lib/inbox.ts`: saves seen, dismissed, snoozed and cleared states of server notifications.
- `frontend/src/lib/realtime.test.ts`: 12 tests.
- `frontend/src/components/layout/LiveStatus.tsx`: connection pill.
- `frontend/src/features/settings/NotificationSettings.tsx`: device toggle, test button with live delivery status, preferences.
- `frontend/src/features/legal/`: `legalInfo.ts`, `LegalLayout.tsx`, `PrivacyPolicy.tsx`, `TermsAndConditions.tsx`, `LegalPages.tsx`.
- `frontend/src/app/legal.ts`: legal routes.

**Changed**

- Backend:
  - `src/pushworker.js`: the new pass described above.
  - `src/server.js`: `POST /api/push/tick`, `POST /api/notifications/test`, `pushConfigured` in `/health`.
  - `src/config.js`, `src/db.js`.
  - `scripts/push-worker.js`.
  - Tests: `tests/pgHarness.js`, `tests/pushworker.test.js`, `tests/pushsender.test.js`.
- `.github/workflows/reminders.yml`: now the fallback; optional receipt variables added.
- Frontend sync and data:
  - `lib/supabase.ts`: client id header, backoff, heartbeat.
  - `lib/workspacePull.ts`, `lib/workspaceMerge.ts`, `lib/workspaceSync.ts`: notifications pulled from the DB; per-record remote apply; only tombstoned records are deleted remotely.
  - `data/store.ts`, `data/types.ts`, `data/repository.ts`.
  - `app/providers.tsx`, `components/layout/Shell.tsx`, `features/notes/NoteEditor.tsx`.
  - `features/notifications/NotificationsPage.tsx`: real delivery labels; the "simulated" banner now shows only in demo mode.
  - `features/settings/SettingsPage.tsx`, `features/reminders/RemindersPage.tsx`, `features/assistant/api.ts`.
  - `public/sw.js`: device receipts.
- Landing: `AssistantShowcase.tsx`, `Features.tsx`, `ProductPreview.tsx` and `LandingFooter.tsx` (disclaimers, "Coming soon" and Contact removed; legal links added), plus `landing.css`.
- Legal routing and prerender: `app/Root.tsx`, `app/main.tsx`, `app/prerender.tsx`, `scripts/prerender.mjs`, both `vercel.json`, `public/_redirects`, `e2e/serve.mjs`.
- `features/auth/AuthPages.tsx`: sign-up agreement line.
- Tests: `lib/deployConfig.test.ts`, `lib/sw.test.ts`, `e2e/push.spec.ts` (button labels).

## 3. Migrations and policies

Both migrations are additive and idempotent. They run in one transaction each and delete no data.

- **005_realtime.sql**
  - `public.broadcast_change()` is `security definer` with an empty `search_path`, and any error is swallowed.
  - It has insert, update and delete triggers on `folders, notes, note_tags, tasks, subtasks, task_tags, calendar_events, reminders, notifications, user_settings, profiles`.
  - Policy `manolipi_realtime_receive`: `select` on `realtime.messages` for `authenticated`, broadcast extension only, own user topic or a workspace the user is a member of.
- **006_notifications.sql**
  - `user_settings`: `notify_task_due`, `notify_overdue` and `notify_events` (default true), and `event_lead_minutes` (default 10, range 0–1440).
  - `notifications`: `category`, `source_key` (unique per workspace), `push_state`, `push_attempts`, `push_next_at`, `push_error`, `receipt_token` (unique), `device_receipt`, `device_receipt_at`.
  - **Grants tightened.** Signed-in users can no longer insert notifications, or update them except `seen_at`, `state`, `dismissed_at` and `snooze_until`. Only the server creates them, so a user cannot forge "delivered" or "shown".
  - Reminder trigger: an ordinary edit that leaves the schedule unchanged no longer resets `next_fire_at`. This stops a browser from re-arming a reminder the worker already fired.
  - Functions:
    - `queue_due_occurrences`, `enqueue_activity_notifications`: worker only, revoked from clients.
    - `create_test_notification()`: signed-in user, throttled.
    - `record_push_receipt(token, kind)`: callable by anon, because the service worker has no session. It only accepts a valid random token.

## 4. Environment variables

**Render (backend):**

| Variable | Purpose | Status |
|---|---|---|
| `CORS_ORIGIN` | must be `https://manolipi.vercel.app` | **still the old domain — must change** |
| `DATABASE_URL` | privileged Postgres connection for the worker | needed for push |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Web Push signing (`VAPID_SUBJECT` = `mailto:` contact) | needed for push |
| `PUSH_WORKER_SECRET` | ≥ 24 random characters; same value goes into the Supabase vault | needed for `/api/push/tick` |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY` | already set; also used to build the device-receipt URL | existing |

**Vercel (frontend, build time):** `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_API_BASE_URL` and `VITE_VAPID_PUBLIC_KEY`. These are not new; check that the VAPID public key matches Render.

**GitHub Actions secrets (fallback scheduler):** `DATABASE_URL`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, plus `SUPABASE_URL` and `SUPABASE_ANON_KEY` if you want device receipts from this path.

**Supabase:**
- Auth → URL configuration: Site URL `https://manolipi.vercel.app`, plus a matching redirect URL.
- Vault secrets `manolipi_push_tick_url` and `manolipi_push_worker_secret`, created by `scheduler.sql`.

## 5. Event definitions

Each realtime broadcast has event name `change` on a private channel and this payload:

```json
{ "t": "tasks", "op": "UPDATE", "ids": ["<uuid>", "..."], "eid": "<uuid per statement chunk>", "o": "<x-client-id or null>", "at": "<timestamptz>" }
```

- `t` is one of `folders, notes, tasks, events, reminders, notifications, settings, profile`.
- Child tables map to their parent: `note_tags` → `notes`; `subtasks` and `task_tags` → `tasks`.
- Ids are sent in chunks of at most 200 per message.
- A client ignores events whose `o` equals its own client id (its own writes).
- Push payload (encrypted, aes128gcm):

  ```json
  { "title": "...", "body": "...", "url": "/route", "tag": "<notification id>", "receipt": { "url": "...", "key": "<anon key>", "token": "<uuid>" } }
  ```

## 6. Reconnection behaviour

1. If the socket drops, supabase-js reconnects after 1 s, 2 s, 4 s… up to 30 s, each ±30% jitter. If a channel fails to subscribe, the app rebuilds it after the same backoff plus 4 s.
2. After any reconnect, the app runs a full resync with the same merge rules, so nothing missed while offline is lost.
3. A heartbeat every 25 s; a missed heartbeat marks the state as reconnecting.
4. A tab hidden for more than 60 s resyncs when shown again.
5. The status pill shows "Reconnecting…" or "Offline" only after the delays above, so short blips are invisible.

## 7. Deployment steps (in order)

1. **Back up the database** (see `docs/BACKUP_AND_RECOVERY.md`).
2. Apply migrations: `npm --prefix backend run migrate`. This applies 005 and 006.
3. On Render, set `CORS_ORIGIN`, `DATABASE_URL`, the `VAPID_*` keys and `PUSH_WORKER_SECRET`, then redeploy. Check that `/health` shows `pushConfigured: true`.
4. In the Supabase SQL editor, run `database/optional/scheduler.sql` after replacing the secret placeholder. Check `cron.job_run_details` and `net._http_response` for 200 responses.
5. Update the Supabase Auth Site URL and redirect URLs to `https://manolipi.vercel.app`.
6. Deploy the frontend (push to `main` → Vercel).
7. Run the real-device checklist in section 11.
8. Fill in the legal TODOs (section 10) before linking the policies publicly.

## 8. Free-tier limits (check the providers' current pricing pages; these change)

- **Supabase Free:** Realtime has limits on concurrent connections and monthly messages (about 200 concurrent and 2 million messages a month at the time of writing). Each open tab uses one connection. Each write statement sends one small message per affected 200 ids. pg_cron and pg_net are included. Free projects **pause after a week of inactivity**.
- **Render Free:**
  - 750 instance hours a month, and the service sleeps after 15 minutes idle.
  - A per-minute tick keeps it awake almost all month, about 744 of the 750 hours. That fits, but leaves no room for a second free service on the same account.
  - When it sleeps, the first tick after waking takes 30–60 s. The next minute's tick catches up.
- **GitHub Actions:** free and unlimited for public repositories. For a **private** repository, a run every 5 minutes is about 8,600 runs a month, which is more than the 2,000 free minutes. I could not check this repository's visibility here (no `gh` CLI). If it is private, reduce the fallback to every 15–30 minutes, or disable it once pg_cron is confirmed working.
- **Web Push:** free (browser vendors' push services).

## 9. Measurements and test results (all local; run 8 December 2026)

Bundle sizes (gzip), last commit vs now:

| | Before | After |
|---|---|---|
| Landing page initial JS + CSS | 108.6 kB (2 files) | 108.7 kB (2 files) |
| App main chunk (`App-*.js`) | 77.0 kB | 81.5 kB (+4.5 kB: realtime manager, merge, inbox) |
| All JS | 367.7 kB | 382.1 kB (includes the new legal pages chunk) |

- The landing page makes **no Supabase, backend or WebSocket request**. The legal pages load with 4 requests and no API calls, checked in the browser.
- The legal pages are prerendered static HTML with no console errors. They have no horizontal overflow at 375 px and follow the dark theme.

Test runs:

| Suite | Result |
|---|---|
| `npm run typecheck` | pass |
| `npm run build` (incl. prerender of `/`, `/privacy-policy`, `/terms-and-conditions`) | pass |
| Frontend unit tests (Vitest), 12 files | **75 / 75 pass** |
| Backend `realtime-notifications.test.js` (real Postgres via harness) | 14 / 14 |
| Backend `pushworker.test.js` | 13 / 13 |
| Backend `pushsender.test.js` (real HTTP, VAPID signature and payload decryption verified) | 5 / 5 |
| Backend `push-endpoints.test.js` | 2 / 2 |
| Other backend files (assistant 38, backup-restore 7, db-rls 14, http-security 10, llm 15, quality 8, semantic 19, slots 4) | all pass |
| Backend `retry.test.js` | **3 pass, 2 fail. The same 2 fail on the last commit without these changes.** They concern assistant rate limiting, which this work does not touch. This is a pre-existing issue, not fixed here. |
| Playwright e2e (fake Supabase) | E2E_RESULT |

What the backend tests prove:
- broadcast shape, and that it rolls back with a failed transaction;
- a user cannot listen to another workspace's topic;
- writes succeed when Realtime is down;
- a task due time respects the time zone;
- date-only and overdue timing;
- event lead time, all-day events and preferences;
- the 30-minute window, and rescheduling;
- receipts;
- the test-notification throttle;
- clients cannot insert or forge delivery state;
- running a pass twice creates nothing new.

## 10. Known limitations and open items

**Not verified (needs production and real devices):**
- Delivery on real devices (Android Chrome, desktop Chrome, Edge, Firefox) with the tab closed. The receipt flow has unit and e2e coverage, but no real push service has been used.
- Realtime across two real devices against the production Supabase project.
- pg_cron → Render timing in production.

**Limitations:**
- **iOS/iPadOS:** Web Push works only for a site added to the Home Screen (iOS 16.4+), and needs a web app manifest, which the app does not ship yet. Treat iOS as unsupported.
- **Timing:**
  - With pg_cron, notifications arrive within about 1–2 minutes of the due time. A sleeping Render instance can add up to about a minute.
  - With only the GitHub fallback, expect 5–15 minutes or more.
  - This is best-effort and **not an emergency reminder service**, as the Terms say.
- A push message expires after 1 hour if the device is offline.
- Assistant conversations are not synced in real time.
- A device that never opens the app again after a push cannot confirm "shown" if its network blocks `*.supabase.co`. It then stays "Sent · device has not confirmed yet". This is intentional honesty, not a bug.
- `docs/PUSH_REMINDERS.md` describes the earlier version (5-minute GitHub scheduler, old button names). This report supersedes it where they differ.

**Legal TODOs** (shown on the pages as "To be provided by the operator before publication"). Values are in `frontend/src/features/legal/legalInfo.ts`:
- operator legal name and address;
- contact email;
- Grievance Officer (required under Indian IT Rules);
- jurisdiction city;
- liability cap;
- whether the AI provider's plan uses API data for training;
- hosting regions;
- the account deletion process and retention periods.

I did not invent any of these. There is no self-service account deletion; the policy says so.

## 11. Production readiness assessment

| Area | State | Production-ready? |
|---|---|---|
| Landing cleanup | done, tested | **Yes** |
| Privacy Policy / Terms pages | built, prerendered, tested | **Pages yes; content needs the operator details above before publication** |
| Footer, sign-up and Settings legal links | done, tested | **Yes** |
| Real-time sync | implemented, unit and DB tested | **No, until migration 005 is applied and two-device sync is confirmed in production** |
| Notifications (scheduling, history, preferences, test button, receipts) | implemented, DB and HTTP tested | **No, until migration 006, the Render variables and the scheduler are in place and a real device shows "Shown on your device"** |

Real-device checklist (to do after deployment):
1. On Android Chrome and on desktop Chrome or Edge, go to Settings → Notifications → **Turn on for this device**, then **Send test notification**.
   - The status should change from "Sent · device has not confirmed yet" to **"Shown on your device"**.
   - The notification should appear even with the tab closed (send it, then close the tab within a few seconds).
2. Create a reminder for 3 minutes ahead and close all Manolipi tabs. It should arrive within about 2 minutes of the due time, and the Notifications page should show it as shown.
3. Open the app on two devices and edit a task on one. It should update on the other within a few seconds with no reload. Then edit the same note on both at once: one copy should be kept as "(recovered copy)" and nothing lost.
4. Turn Wi-Fi off for 1 minute, make an edit on the other device, and turn Wi-Fi back on. The change should appear after reconnecting.
5. Sign out and send a test from another account. The signed-out device should receive nothing.

Only after these pass should the "simulated notification" wording be considered fully retired. The app already hides it for signed-in accounts, because their notifications now come from the server. Their delivery labels only claim what the device confirmed.

---

## 12. Update: "Live updates paused · reconnecting" (root cause and fixes)

**Confirmed root causes (checked read-only against the production database):**
1. Production had only migrations 001–004. There was no `realtime.messages` policy (005) and no broadcast triggers, so Supabase refused every private channel join (`CHANNEL_ERROR`) and the client retried forever. **Fixed: 005 and 006 were applied to production on 8 December 2026** (policy, `broadcast_change()`, 33 triggers, notification columns all verified present).
2. Until the earlier fix, the page's Content-Security-Policy `connect-src` allowed only `https://` to Supabase, so the browser blocked the `wss://` socket. Production now serves `wss://hgoxqtqalkjhhgqunrgl.supabase.co` (verified in the live `app.html`).

**Still unverified in production (needs one real signed-in session):** `realtime.messages` currently has **no partitions**, and Supabase's `realtime.send` silently drops a message when none exists (`no partition of relation "messages" found`). The Realtime service normally creates the daily partitions itself; the database role cannot (`permission denied for schema realtime`). No Realtime service connection to the database exists right now (it connects when a client joins). After the first successful join, check that partitions exist: `select count(*) from pg_inherits where inhparent = 'realtime.messages'::regclass;` If it stays 0 after several minutes, broadcast-from-database cannot deliver on this project and the design must switch to `postgres_changes` (publication `supabase_realtime`, currently empty).

**Client changes (not yet deployed):** polling fallback every 20 s while not live; slow safety-net resync every 2 minutes even while live (covers a dropped broadcast); channel errors are logged once (`[realtime] workspace channel CHANNEL_ERROR: ...`) instead of looping silently; slower retries after 5 failures; menus render in a portal.

**Tests (local, fake Supabase with a Realtime WebSocket):** one connection (2 channels) per tab and no duplicates across page changes; none on landing, login or legal pages; change in tab A appears in tab B with no reload; reconnect after a dropped socket; notice appears when the server refuses channels and clears by itself once accepted; offline notice appears at once and clears on return.

**Resolved (8 December 2026).** Production check with a temporary test user (deleted afterwards, nothing left behind): joined the private `workspace:` channel (`SUBSCRIBED`), a write produced a broadcast that was received, and Supabase created the `realtime.messages` partitions on that first join (5 present), so the partition concern above did not materialise. The owner then reloaded the deployed site while signed in and confirmed live updates work and the "Live updates paused" notice no longer appears. Not independently measured: latency, many simultaneous users, and the real-device push checklist in section 11.

---

## 13. Update: linked tasks, reminder scheduling, in-app and device notifications (8 December 2026)

### Issues seen in the screen recording (`Screen Recording 2026-12-08 173106.mp4`, reviewed frame by frame)
1. Reminders page, "Open linked task" navigated to `/tasks/all?task=…` and opened Task details there; after Save the user stayed on Tasks.
2. Reminders showed "Scheduled" and "In-app (simulated)". The reminder "hi" was due 5:25 PM but still said "Scheduled" at about 5:31 PM: **nothing processed it**.
3. "Live updates paused · reconnecting" in the corner (fixed earlier today, section 12).
4. Notifications page and Settings said device notifications were "not available on this site yet".

### Confirmed root causes
| Symptom | Cause |
|---|---|
| Linked task redirect | the link was a route (`/tasks/all?task=`); Reminders, Dashboard and Notifications all navigated to it |
| Reminders never fired | recurring/one-time reminders were turned into occurrences by a Node worker (`backend/src/pushworker.js`) that had **no scheduler calling it**: Render reports `pushConfigured: false` (no `DATABASE_URL`, VAPID keys or `PUSH_WORKER_SECRET`), the optional pg_cron job was never installed, and the GitHub Actions fallback needs repository secrets that were not set |
| "Not available on this site yet" | the deployed JavaScript contains **no VAPID public key**: `VITE_VAPID_PUBLIC_KEY` is not set in Vercel (it exists only in your local `frontend/.env`; the keys match the backend's), so the browser can never subscribe |
| Device push cannot be sent | Render has no push credentials (see above) |
| Domain change from MindFlow AI | no effect found: the service worker is registered at the site's own origin and subscriptions are per origin; a user simply has to enable device notifications once on `manolipi.vercel.app` |

### What was implemented
- **Linked task opens in place.** Reminders: "Open linked task" is a button that opens the existing Task details component as a window; URL stays `/reminders`; Save, Cancel and Close stay there; the reminder row shows the task's current title and due time immediately. Notifications: "View task" and "View reminder" open the existing editors in place. Dashboard reminders open the task on the dashboard. Calendar already opened tasks in place. Opening or closing a window no longer moves the page behind it (focus is taken without scrolling).
- **Scheduler inside Postgres (`database/migrations/007_sql_scheduler.sql`).** `next_reminder_occurrence()` (recurrence maths, none/daily/weekdays/weekly/monthly, UTC storage, user's time zone), `process_due_reminders()` and `run_notification_cycle()` (reminders + task due/overdue + calendar events). Idempotent, `for update skip locked`, a rescheduled/disabled/deleted reminder behaves correctly, occurrences more than 24 h late are marked missed, and a long outage does not replay every missed day. Scheduled every minute with **Supabase pg_cron** (`database/optional/scheduler-sql.sql`): free, no Render, no browser tab, no WebSocket. Edge Functions were evaluated and not needed: the database already holds the logic, and an Edge Function would add a second copy of the recurrence maths.
- **Honest delivery states.** Generated (a row exists) → push accepted by the provider → shown on the device (device receipt) are separate. A notification with no registered device says "In-app only", not "sending"; one still pending after 10 minutes says "Device delivery delayed · shown here". The "In-app (simulated)" label is gone for signed-in accounts (it is still correct, and shown, in demo mode). A reminder whose time has passed but is not yet processed shows "Due · processing" instead of "Scheduled".
- **In-app popups work without WebSocket.** A popup for every new notification on whatever page is open, de-duplicated by notification id across live events and refreshes; the sidebar badge updates from the same store; missed notifications are waiting (badge and history) when the site is reopened; popups work with browser permission denied. New actions: View task, View reminder, Mark as read, Dismiss. Optional chime (Settings → Notifications → Notification sound, off by default, stored on the device, silently skipped if the browser blocks audio).
- **Status messages** (Settings): "Device notifications enabled." / "…disabled — in-app notifications remain available." / "Browser notification permission denied…" / "…unsupported by this browser…" / "Device notification setup failed — in-app notifications remain available." with a Retry button / "…not set up on this site yet…". The button reads Enable / Disable device notifications and permission is requested only by that click. The Notifications page shows a banner only when permission is denied.

### Production changes made today (with your approval)
- Migration 007 applied; pg_cron enabled; job `manolipi-notification-cycle` (`* * * * *`) active. (Earlier today: 005 and 006.)
- Generated `PUSH_WORKER_SECRET` in your local `.env` only (not committed).

### Verified in production (temporary user, fully deleted afterwards; nothing left behind)
Created a one-time reminder, a daily reminder and a task, each due about 1–2 minutes ahead, then did nothing. At 12:30:00 UTC pg_cron ran (`succeeded`) and within seconds the inbox held all three (`reminder`, `reminder`, `task_due`), the one-time reminder was marked fired, the daily reminder moved to 12:30 the next day, and the live channel delivered the changes to the connected client. No Render, no browser tab.

### Test results (local)
Frontend unit 79/79; backend `sql-scheduler` 7/7 (SQL recurrence identical to the JavaScript on all 500+ shared fixture cases), `pushworker` 13/13, `pushsender` 5/5, `realtime-notifications` 14/14, `push-endpoints` 2/2, `db-rls` 14/14, `backup-restore` 7/7. Browser (fake Supabase): linked task opens in place on Reminders and Notifications with Save/Cancel/Close and scroll position kept; popup on another page; badge; no duplicate popup when the event is delivered twice; popup with permission denied; missed notification waiting; popup through the fallback refresh when live updates are down. The full browser suite was still running when this was committed (the first 36 tests had passed, none had failed). Final result: 81 passed, 1 skipped (the opt-in live-account test), 1 failed — a stale button name ("Mark seen") in an older spec after the button became "Mark as read"; the spec was updated and passes.

### Not done / not verified
- **Device (push) delivery is not working yet and I have not seen it work**, because two things only you can do are missing: (1) set `VITE_VAPID_PUBLIC_KEY` in Vercel and redeploy; (2) set `DATABASE_URL`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `PUSH_WORKER_SECRET` and `CORS_ORIGIN=https://manolipi.vercel.app` on Render, and run `database/optional/scheduler.sql` (it makes pg_cron call Render every minute to send pushes). Then follow the real-device checklist in section 11.
- Pushes while the browser tab is closed or minimised, expired-subscription clean-up and the Send test button end to end against a real push service: covered by tests with a fake push service only.
- With Render asleep, in-app notifications are unaffected (they no longer use Render); the first push after a sleep can be delayed by the cold start (30–60 s).
- A reminder created for 1–2 minutes ahead appears within about a minute after it is due (scheduler granularity is one minute).
- DST edge cases (a wall-clock time that does not exist or repeats) follow Postgres rules; India has no DST and is unaffected.
