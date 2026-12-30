# Manolipi

A personal productivity workspace that combines **notes, tasks, reminders, a calendar with Indian public holidays and festivals, and an AI assistant** that answers questions from your own data.

> **Status:** active development. Features are labelled **Implemented** or **Planned** throughout this document.

---

## Table of Contents

1. [Overview](#overview)
2. [Objectives](#objectives)
3. [Key Features](#key-features)
4. [Technology Stack](#technology-stack)
5. [System Architecture](#system-architecture)
6. [Folder Structure](#folder-structure)
7. [Frontend Modules](#frontend-modules)
8. [Backend Modules](#backend-modules)
9. [AI Assistant](#ai-assistant)
10. [Database Architecture and Supabase](#database-architecture-and-supabase)
11. [Authentication and Session Management](#authentication-and-session-management)
12. [Calendar, Tasks, Notes, Reminders, Festivals and Public Holidays](#calendar-tasks-notes-reminders-festivals-and-public-holidays)
13. [Prerequisites](#prerequisites)
14. [Environment Variables](#environment-variables)
15. [Local Development](#local-development)
16. [API Overview](#api-overview)
17. [Security and Privacy](#security-and-privacy)
18. [Deployment](#deployment)
19. [Current Limitations and Future Enhancements](#current-limitations-and-future-enhancements)
20. [Repository Information](#repository-information)

---

## Overview

Manolipi is a web application with three parts:

- **Frontend:** a React single-page app with a rich-text notes editor, task management, reminders, a multi-view calendar, a notification inbox, search and settings.
- **Backend:** a small Node.js HTTP service with no runtime dependencies. It powers the AI assistant, including streaming chat, conversation history and confirmation-gated proposals.
- **Database:** Supabase (PostgreSQL) with Row Level Security (RLS) and Supabase Auth.

The AI assistant answers only from the signed-in user's own notes, tasks, events, reminders and earlier conversations, plus a shared holiday dataset. It can suggest new tasks and reminders, but **nothing is created until the user confirms**.

## Objectives

- Keep notes, tasks, reminders and calendar items in one place.
- Provide an assistant grounded in the user's own data, with source citations.
- Keep each account's data isolated, both in the browser and in the database.
- Show Indian public holidays and festivals alongside personal items, using a stored dataset rather than model-generated dates.

## Key Features

### Implemented

| Area | Capabilities |
|---|---|
| **Dashboard** | Greeting, Quick Capture (save as note, add task, extract with AI), upcoming events, upcoming holidays and festivals, task overview |
| **Notes** | Rich-text editor (Tiptap), folders, tags, pin, favorite, archive, trash, exclude-from-AI flag, checklist items convertible to linked tasks, export |
| **Tasks** | Title, description, due date and time, priority (low, medium, high), status (backlog, in progress, completed), tags, subtasks, linked reminders; Today and other views |
| **Reminders** | Date, time, time zone, repeat rule (none, daily, weekdays, weekly, monthly), in-app delivery channel |
| **Notifications** | In-app inbox with seen, snooze and dismiss |
| **Calendar** | Month, Week, Day and Agenda views; Create menu (Event, Task, Reminder); click-to-create; drag-and-drop rescheduling; filter chips; title search; conflict warnings for overlapping timed events; "+more" popups; detail popups; holiday and festival items |
| **Holidays and festivals** | Read-only items from the `calendar_holidays` table, shown on the Calendar and Dashboard; "Remind me" creates your own reminder |
| **AI Assistant** | Streaming chat, per-user conversation history, scope selector (workspace, note, tasks), context attach, cited answers, how-to answers about the app, overlap detection, free-slot suggestions for pending tasks, confirmable task and reminder proposals |
| **Search** | Global search (Ctrl+K) over notes and tasks |
| **Settings** | Profile, time zone, theme (system, light, dark), accessibility (larger text, high contrast, reduce motion), AI privacy, export and import, delete data |
| **Authentication** | Email and password through Supabase Auth, password reset, persistent sessions shared across tabs |

### Planned (not implemented)

See [Current Limitations and Future Enhancements](#current-limitations-and-future-enhancements).

## Technology Stack

**Frontend** (`frontend/package.json`)

- React 19, React Router 7, TypeScript, Vite
- Tailwind CSS 4
- Tiptap 2 (rich-text editor)
- `@supabase/supabase-js` 2
- `lucide-react` (icons), `zod` (validation)
- Vitest (tests)

**Backend** (`backend/package.json`)

- Node.js **20.6 or newer**, using the built-in `node:http` module (no runtime dependencies)
- `pg` as a dev dependency, used only by the migration and import scripts
- Node's built-in test runner

**Data and services**

- Supabase: PostgreSQL, Auth, Row Level Security
- An LLM provider through an OpenAI-compatible endpoint, or Anthropic (`LLM_PROVIDER`)

## System Architecture

```
┌──────────────────────────┐        ┌──────────────────────────────┐
│  Frontend (React + Vite) │        │  Supabase                    │
│                          │  Auth  │  - Auth (JWT)                │
│  Browser store           │◄──────►│  - PostgreSQL + RLS          │
│  (localStorage, per user)│        │  - calendar_holidays         │
│          │  one-way sync │───────►│  - workspace tables          │
└──────────┼───────────────┘        └──────────────▲───────────────┘
           │ Bearer JWT (SSE for chat)             │ reads with the user's JWT
           ▼                                       │ (RLS applies)
┌──────────────────────────┐                       │
│ Backend (Node, node:http)│───────────────────────┘
│  auth → rate limit →     │
│  retrieval → prompt →    │──────► LLM provider (OpenAI-compatible or Anthropic)
│  LLM → validate citations│
└──────────────────────────┘
```

Key design points:

- **The browser store is the source of truth for workspace data.** It is kept in `localStorage` under per-account keys (`mindflow.workspace.v1:<userId>`).
- **Sync is one-way.** `workspaceSync.ts` mirrors browser data to Supabase so the assistant can read it. The app does not yet pull workspace data from the database back into the browser.
- **The assistant reads Postgres under the user's own JWT.** RLS applies, and user reads do not use the service-role key.
- **Holidays are different.** They are read by the frontend directly from `calendar_holidays` and cached locally for 7 days.
- **Demo mode.** If the Supabase environment variables are missing, the frontend runs in a local demo mode.

## Folder Structure

```
Mindflow/
├── README.md
├── .env.example              # variable names with placeholders
├── .gitignore                # ignores .env, .env.*, node_modules
├── backend/
│   ├── package.json
│   ├── src/                  # server, auth, chat, retrieval, prompt, llm, ...
│   ├── scripts/              # migrate, import-holidays, llm-smoke
│   └── test/                 # node --test suites
├── database/
│   ├── schema.sql            # what the app stores today
│   ├── schema_future.sql     # planned tables, not used by the app yet
│   ├── DATABASE.md           # feature → table mapping
│   ├── migrations/
│   │   ├── 001_ai_conversations.sql
│   │   └── 002_calendar_holidays.sql
│   └── tests/                # validation harness (disposable DBs only)
└── frontend/
    ├── package.json
    ├── vite.config.ts        # dev server: localhost:5173
    └── src/
        ├── app/              # routing and shell
        ├── components/       # layout/, ui/
        ├── data/             # store, repository, selectors, schedule, holidays, ...
        ├── features/         # assistant, auth, calendar, dashboard, notes,
        │                     # notifications, reminders, search, settings, tasks
        ├── lib/              # supabase, authSync, authStorage, workspaceSync, ...
        └── styles/
```

## Frontend Modules

**Routes**

| Route | Access | Page |
|---|---|---|
| `/login`, `/register`, `/reset-password`, `/update-password`, `/auth/confirm` | Public | Authentication |
| `/` | Protected | Dashboard |
| `/notes`, `/notes/:noteId` | Protected | Notes list and editor |
| `/search` | Protected | Search |
| `/tasks` (redirects to `/tasks/today`), `/tasks/:view` | Protected | Tasks |
| `/calendar` | Protected | Calendar |
| `/reminders` | Protected | Reminders |
| `/notifications` | Protected | Notification inbox |
| `/assistant` | Protected | AI Assistant |
| `/settings` | Protected | Settings |

**Feature folders** (`frontend/src/features/`): `assistant`, `auth`, `calendar`, `dashboard`, `notes`, `notifications`, `reminders`, `search`, `settings`, `tasks`.

**Data layer** (`frontend/src/data/`): `store` (state and persistence), `repository` (all write actions), `selectors`, `schedule`, `time`, `holidays` (loading and caching), `types`, `seed`, `hooks`, `editorDoc`, `exporters`.

**Library helpers** (`frontend/src/lib/`):

- `supabase`: the client, created only when the environment is configured.
- `authSync`: auth state handling.
- `authStorage`: where the sign-in is stored.
- `workspaceSync`: one-way browser → Supabase mirror.
- `assistantContext`: builds context for the assistant.
- `dbIds`: ID helpers.

## Backend Modules

All files are in `backend/src/`.

| Module | Responsibility |
|---|---|
| `server.js` | HTTP routing, SSE responses, CORS, body-size limit, per-IP rate limit |
| `auth.js` | Authenticates the request's Bearer token |
| `config.js` | Reads environment variables, limits and defaults |
| `chat.js` | Chat orchestration; conversations; proposal edit, confirm and cancel |
| `retrieval.js` | Deterministic intent detection and context retrieval |
| `db.js` | Fixed, parameterised Supabase queries made with the user's JWT |
| `prompt.js` | Fixed system prompt and backend rules |
| `knowledge.js` | Static product guide used for "how do I…" questions |
| `slots.js` | Deterministic free-slot suggester |
| `validate.js` | Validates citations in model output |
| `sanitize.js` | Sanitizes and redacts text |
| `ratelimit.js` | Per-user, per-day, concurrency and IP limits |
| `llm.js` | Streaming LLM client (OpenAI-compatible or Anthropic) |

**Scripts** (`backend/scripts/`): `migrate.js`, `import-holidays.js`, `llm-smoke.js`.

**Tests** (`backend/test/`): assistant behaviour (including per-user isolation using a fake database with two users), slot suggester, LLM client.

## AI Assistant

### What it does (Implemented)

- Answers questions about the user's **notes, tasks, calendar events, reminders and earlier conversations**.
- Answers questions about **Indian public holidays and festivals**, such as the next festival or holidays in a month, from the stored dataset.
- Answers **"how do I…" questions** about Manolipi from a fixed product guide (`knowledge.js`).
- **Summarises and plans:** what is due, a day or week plan, overlapping events.
- **Suggests free time slots for pending tasks.** The calculation is deterministic and code-driven, and the model only explains the result. Current defaults:
  - 7-day window
  - Working hours 09:00–18:00
  - One hour per task
  - Around timed calendar events
  - Past time is excluded
- **Proposes new tasks and reminders.** The user can edit, confirm or cancel a proposal, and nothing is created before confirmation.
- Streams responses (SSE) and keeps **per-user conversation history**.
- Supports a **scope selector** (workspace, one note, or tasks).

### What it does not do

- It cannot edit or delete existing records.
- It does not create calendar events. Only tasks and reminders can be proposed.
- Slot suggestions use fixed defaults. Working hours and per-task duration are not user-configurable yet.

### Account-specific data access

- Each request is authenticated, and the user ID is taken from the verified token, never from the request body.
- Database reads use fixed, parameterised queries under the **user's own JWT**, so RLS limits results to that user's rows.
- Conversations are author-only through a restrictive RLS policy (`001_ai_conversations.sql`).
- The browser keeps workspace data in per-account storage keys, so switching accounts in the same browser does not share data.
- The shared holiday table is the only non-personal dataset the assistant can use.

### Safeguards

- Intent detection and retrieval are deterministic, not decided by the model.
- The system prompt and rules are fixed in code.
- Model output is checked by `validate.js`, and citations that don't match retrieved sources are dropped.
- Input and context are sanitized and redacted (`sanitize.js`).
- Limits apply per minute and per day, plus concurrency and per-IP limits.
- Settings include AI privacy controls (turn the assistant off, cloud processing consent, minimal context) and a per-note "exclude from AI" flag.

## Database Architecture and Supabase

**Source files:** `database/schema.sql` (current), `database/schema_future.sql` (planned), `database/migrations/`, and `database/DATABASE.md` (feature-to-table mapping).

### Tables used today (`schema.sql`)

`profiles`, `user_settings`, `workspaces`, `workspace_members`, `folders`, `notes`, `tags`, `note_tags`, `note_blocks`, `tasks`, `subtasks`, `task_tags`, `calendar_events`, `reminders`, `reminder_occurrences`, `notifications`, `ai_messages`, `ai_citations`, `ai_proposals`

Plus the following, added by migrations:

- `ai_conversations` and related AI message changes (`001_ai_conversations.sql`)
- `calendar_holidays` (`002_calendar_holidays.sql`)

### Enum types

`theme_pref`, `member_role`, `task_status`, `task_priority`, `repeat_rule`, `delivery_channel`, `occurrence_state`, `notification_kind`, `notification_state`, `ai_role`, `ai_scope`, `ai_intent`, `proposal_status`.

### Database functions

Examples from the schema:

- Notes: `save_note_content`, `search_notes`
- Tasks and reminders: `reopen_task`, `materialize_due_reminders`, `dispatch_due_occurrences`, `snooze_notification`
- AI proposals: `confirm_ai_proposal`, `cancel_ai_proposal`
- Data management: `delete_workspace_data`, `delete_trashed_notes`
- Dashboard: `dashboard_task_counts`
- Triggers for `updated_at`, signup (`handle_new_user`) and folder-cycle prevention

### `calendar_holidays`

| Column | Notes |
|---|---|
| `holiday_date`, `name`, `description` | Date is a plain date, with no time zone |
| `category` | `public_holiday`, `festival`, `restricted`, `observance` |
| `country`, `state` | Current data is nationwide only (`state` is null) |
| `translations` | JSON, for example a Hindi name |
| `source_name`, `source_url` | Provenance |
| `verification_status` | `official`, `third_party`, `tentative` |
| `dedupe_key` | Unique, which makes imports idempotent |

RLS allows `select` for authenticated users only.

### Row Level Security

RLS is enabled on the workspace tables. Policies scope rows to the owning user or workspace member.

### Planned tables (`schema_future.sql`, not used by the app)

`note_versions`, `files`, `push_devices`, `outbox_events`, `audit_log`, `ai_runs`, `note_chunks`.

### Holiday importer

`npm run import:holidays` (in `backend/`):

- Downloads two public iCalendar feeds (English and Hindi names).
- Classifies and de-duplicates records, then upserts them idempotently.
- Attaches a Hindi name only when the match is unambiguous.
- Supports `--dry-run` and `--csv <file>` for an official list. Official rows are stored with status `official` and replace the matching third-party row.
- Dates come from the feed only. A language model never generates them.

### Migrations

`npm run migrate` applies the files in `database/migrations/`. Applied files are tracked in a `_mindflow_migrations` table.

## Authentication and Session Management

- **Provider:** Supabase Auth (email and password), with registration, password reset and email confirmation routes.
- **Persistent sessions:** the Supabase session is held in `localStorage`, so a refresh, a new tab or a reopened browser stays signed in until the user signs out or the session is revoked. Access tokens renew automatically. On a shared computer, sign out when you finish.
- **Post-login redirect:** a successful sign-in always lands on the Dashboard (`/`).
- **Route guard:** `RequireAuth` protects the app shell.
- **Sign-out:** local scope (`signOut({ scope: 'local' })`), which ends the session in every tab of this browser and opens the sign-in page. Other devices stay signed in. The cached workspace is deleted unless it holds edits that have not reached the database.
- **Per-account workspace:** data is stored under `mindflow.workspace.v1:<userId>`, and switching accounts switches workspaces.
- **Backend:** every `/api/ai/*` request needs a valid Bearer token. The token's user identity is used for all queries.
- **Demo mode:** without Supabase configuration, the frontend falls back to a local demo session.

## Calendar, Tasks, Notes, Reminders, Festivals and Public Holidays

**Calendar**

- Views: Month, Week, Day, Agenda.
- Create menu for Event, Task and Reminder, and click-to-create on a date or time slot.
- Drag-and-drop to reschedule events, tasks and reminders.
- Filter chips: Events, Tasks, Reminders, Public Holidays, Festivals.
- Item states: overdue warning, completed check, conflict warning for overlapping timed events.
- Search by title, "+more" popups, and detail popups.

**Tasks:** status, priority, due date and time, tags, subtasks and linked reminders. Completing a task pauses its linked reminders, and reopening it offers to restore them.

**Notes:** rich-text editor, folders, tags, pin, favorite, archive, trash. Checklist items can become linked tasks. Export is available (Markdown for notes, JSON for full backups).

**Reminders:** repeat rules are none, daily, weekdays, weekly and monthly. Delivery is currently **simulated in-app**: reminders appear in the Notifications inbox **only while Manolipi is open**.

**Public holidays and festivals**

- Light-green public holidays and light-purple festivals, shown as read-only all-day items.
- Data covers 2021–2031, nationwide only (558 records at the time of the last import), from a third-party public feed. Some dates are marked tentative.
- Items cannot be edited, but "Remind me" creates a normal reminder.
- Data is cached in the browser for 7 days.

## Prerequisites

- **Node.js 20.6 or newer** and npm
- A **Supabase project** (URL, anon key, and a Postgres connection string for migrations)
- An **LLM provider API key** for the assistant, either OpenAI-compatible or Anthropic

## Environment Variables

Copy `.env.example` to `.env` at the project root and fill in your own values. **Never commit `.env`.** The `.gitignore` excludes `.env` and `.env.*` but keeps `.env.example`.

```env
# Supabase
SUPABASE_URL=<your-supabase-project-url>
SUPABASE_ANON_KEY=<your-supabase-anon-key>
SUPABASE_SERVICE_ROLE_KEY=<your-service-role-key>        # server-side only; never expose to the browser
SUPABASE_JWKS_URL=<your-supabase-jwks-url>

# Database (used by migrate / import scripts)
DATABASE_URL=<postgres-connection-string>
DATABASE_URL_DIRECT=<direct-postgres-connection-string>

# LLM
LLM_PROVIDER=<provider>
LLM_BASE_URL=<openai-compatible-base-url>
LLM_API_KEY=<your-llm-api-key>
LLM_MODEL=<model-name>
LLM_MAX_TOKENS=<number>
LLM_TIMEOUT_MS=<number>
LLM_MAX_RETRIES=<number>
# ANTHROPIC_API_KEY=<your-anthropic-api-key>             # when using Anthropic

# Assistant limits
AI_RATE_PER_MINUTE=<number>
AI_RATE_PER_DAY=<number>
# Also read by backend/src/config.js (optional):
# AI_HISTORY_MESSAGES, AI_IP_RATE_PER_MINUTE, AI_MAX_CONCURRENT,
# AI_MAX_CONTEXT_CHARS, AI_MAX_MESSAGE_CHARS

# Frontend (exposed to the browser: anon key only)
VITE_SUPABASE_URL=<your-supabase-project-url>
VITE_SUPABASE_ANON_KEY=<your-supabase-anon-key>
VITE_API_BASE_URL=<backend-base-url>

# Server
PORT=8000
CORS_ORIGIN=http://localhost:5173
APP_ENV=<environment-name>
```

The frontend also reads `frontend/.env`, which needs only the three `VITE_*` variables.

> Only the `VITE_*` variables are bundled into browser code. Keep service-role keys, database URLs and LLM keys out of the frontend.

## Local Development

**Backend** (reads `../.env`)

```bash
cd backend
npm install
npm run migrate          # apply database/migrations (needs DATABASE_URL)
npm run import:holidays  # optional: load holidays (add -- --dry-run to preview)
npm run dev              # watch mode; or: npm start
npm test                 # node --test
npm run smoke            # LLM connectivity check
```

**Frontend**

```bash
cd frontend
npm install
npm run dev              # http://localhost:5173
npm run typecheck
npm test                 # vitest
npm run build            # typecheck, vite build, then prerender the landing page into dist/index.html
npm run preview
```

Initial database setup: apply `database/schema.sql` to your Supabase project (SQL editor or `psql -f`), then run the migrations. Confirm this order against `database/DATABASE.md` for your setup.

Health check: `GET http://localhost:8000/health` returns `{ ok: true, llmConfigured: <boolean> }`.

## API Overview

Base URL is the backend (default port `8000`). Everything except `/health` requires `Authorization: Bearer <Supabase access token>`.

| Method | Path | Purpose |
|---|---|---|
| GET | `/health` | Liveness and LLM configuration status |
| GET | `/api/ai/conversations` | List the user's conversations |
| POST | `/api/ai/conversations` | Create a conversation |
| GET | `/api/ai/conversations/:id` | Load a conversation with messages |
| PATCH | `/api/ai/conversations/:id` | Update a conversation |
| DELETE | `/api/ai/conversations/:id` | Delete a conversation |
| POST | `/api/ai/chat` | Chat. Streams Server-Sent Events: `meta`, `status`, `delta`, `done`, `error` |
| PATCH | `/api/ai/proposals/:id` | Edit a pending proposal |
| POST | `/api/ai/proposals/:id/confirm` | Confirm a proposal, which creates the task or reminder |
| POST | `/api/ai/proposals/:id/cancel` | Cancel a proposal |

IDs must be UUIDs. Request bodies are limited to 96 KB. Rate-limit responses use HTTP 429.

Workspace data and holidays are read and written by the frontend through Supabase directly, not through this backend.

## Security and Privacy

- Secrets live in `.env`, which is git-ignored. Only `.env.example` with placeholders belongs in version control.
- The browser receives only the Supabase URL and anon key.
- RLS is enabled on user tables. Conversations are author-only. Holidays are readable by authenticated users only.
- The assistant uses fixed queries and a fixed prompt, validates citations, and sanitizes and redacts input.
- Assistant actions are limited to proposals that the user confirms. It cannot edit or delete records.
- Rate limits apply per user (per minute and per day), per IP, and for concurrency.
- Users can disable the assistant, control cloud-processing consent, and exclude individual notes from AI.
- Signing out clears assistant conversations from the screen.
- Settings include export, import and delete-data options.

## Deployment

Deployment configuration (Dockerfiles, CI, hosting manifests) is **not included** in the repository. In general:

1. **Database:** create a Supabase project, apply `database/schema.sql`, run `npm run migrate`, and optionally `npm run import:holidays`.
2. **Backend:** run `npm start` on any Node 20.6+ host with the environment variables above. Set `CORS_ORIGIN` to your frontend's origin and `PORT` as required.
3. **Frontend:** run `npm run build` in `frontend/` and serve the `dist/` output from any static host. Set `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` and `VITE_API_BASE_URL` at build time. Serve `dist/index.html` (the prerendered public landing page) at `/` and `dist/app.html` (the app shell) for every other path; `vercel.json` and `frontend/public/_redirects` already do this. The landing page loads no auth code and calls neither Supabase nor the backend, so it stays up while the backend sleeps.
4. Provide secrets through your host's secret manager, never through committed files.

## Current Limitations and Future Enhancements

**Limitations of the current build **

- Reminder delivery is simulated in-app and works only while the app is open.
- Browser → Supabase sync is one-way. Data is not pulled from the database into the browser.
- Holiday data is nationwide only and comes from a third-party feed. Some entries are tentative, and Telugu names are not populated.
- The assistant cannot create calendar events, and cannot edit or delete records.
- Free-slot suggestions use fixed working hours and one hour per task.

**Planned**

- Push notifications (FCM), registered devices and background alarms
- Recurring calendar events and recurring tasks
- State-specific holiday data and an official government-sourced dataset
- Telugu holiday names
- AI-created calendar events
- User-configurable working hours and task durations for slot suggestions
- Two-way sync, so the database can populate the browser
- Tables already drafted in `database/schema_future.sql`: note versions, files, push devices, outbox, audit log, AI run telemetry, vector chunks

