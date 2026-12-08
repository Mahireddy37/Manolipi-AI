# Background reminder notifications (Web Push)

> **Updated December 2026:** scheduling, inbox history, task and event notifications, device receipts and the Settings controls changed. See [production-readiness-report.md](production-readiness-report.md). Where the two differ, that report is current: the button is now *Turn on for this device*, the tag is the notification id, every due item creates an inbox entry even with no device subscribed, and the main scheduler is pg_cron calling the backend every minute.

## How it works
1. In **Settings → Notifications**, the user clicks *Enable background reminders*. The browser asks for permission, registers `/sw.js`, subscribes with the VAPID public key, and the subscription is stored in `push_subscriptions` (RLS: each user sees and writes only their own rows).
2. A **worker** (`backend/scripts/push-worker.js`) runs on a schedule. Each pass: `materialize_due_reminders()` turns due rules into occurrences → repeating reminders are advanced with the same recurrence maths as the browser (`backend/src/recurrence.js`, locked to the frontend by `tests/fixtures/recurrence.json`) → each due occurrence is sent to the owner's subscriptions.
3. The browser's push service wakes the service worker even when the tab/window is closed; it shows the notification. Clicking opens/focuses the app at the reminder's route.

Guarantees (all covered by `backend/tests/pushworker.test.js` and `frontend/src/lib/sw.test.ts`):
- **No duplicates:** unique `(reminder_id, scheduled_at)` occurrence, `for update skip locked` claim, unique notification per `(occurrence, channel)`, and the notification `tag` is the occurrence id, so a retried push replaces rather than stacks. If the app is open and visible, the worker's push is suppressed (the in-app alert already showed it).
- **Retries:** transient failures (429/5xx/network) retry with 1, 2, 4, 8 minute back-off up to 5 attempts, then `failed`. A reminder more than 24 h late becomes `missed` instead of firing at a surprising time.
- **Honest status:** `provider_accepted` means the push service accepted it — not that the user saw it. No subscription, expired subscription (404/410, which are also deleted) or an exhausted retry never create a "delivered" notification.
- **Privacy:** payload is the reminder title and a route only; logs contain counts, never titles or endpoints. Sign-out unsubscribes the device so another account on the same browser never receives the previous user's reminders.

## One-time setup (needs your accounts — not done by the code)
1. `npm --prefix backend run push:keys` → VAPID key pair. Put the **public** key in `frontend` env as `VITE_VAPID_PUBLIC_KEY` (build-time) and the **private** key only in the worker's secrets.
2. Apply `database/migrations/004_push.sql` (`npm --prefix backend run migrate`). Additive; deletes nothing.
3. Choose a scheduler (free options):
   - **GitHub Actions** (`.github/workflows/reminders.yml`): every 5 minutes at best, frequently delayed by minutes; paused after 60 days of repository inactivity. Secrets: `DATABASE_URL`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (`mailto:` contact).
   - **Always-on free host** running `npm --prefix backend run push:worker -- --loop` (every 60 s) for tighter timing.
4. The site must be served over **HTTPS** (service workers and push require a secure context; `localhost` is exempt).

## Limits you should tell users about
- Delivery time depends on the scheduler (minutes with GitHub cron) and on the push service; it is best-effort, not guaranteed.
- The device must be on and online. Push services hold a message for `TTL` (1 h here) and then drop it.
- **iOS/iPadOS:** only works for the site installed to the Home Screen (iOS 16.4+) and needs a web app manifest, which this app does not yet ship — treat iOS as unsupported until that is added.
- **Android Chrome / desktop Chrome, Edge, Firefox:** work, but aggressive battery savers or "force stop" can block them; Focus/Do-Not-Disturb silences them; Brave needs its push-messaging setting enabled.
- Permission *denied* in the browser can only be reversed by the user in site settings; the app shows "Blocked in browser settings".
- Subscriptions are per browser profile/device; each device must opt in.

## Manual verification checklist (cannot be automated here)
1. Enable in Settings on a deployed HTTPS build; confirm a row appears in `push_subscriptions` for that user only.
2. Create a reminder 3 minutes ahead, **close the tab and the browser window**, and confirm the notification arrives, once.
3. Click it: the app opens at the reminder route. Check `reminder_occurrences.state = 'provider_accepted'`.
4. Revoke permission in browser settings → next due reminder becomes `missed`/subscription removed, no crash.
5. Sign out, then sign in as a second account on the same browser: the first account's reminders must not appear.
