# MindFlow AI — frontend (phase 1, demo mode)

React + TypeScript + Vite + Tailwind CSS v4 + Tiptap, built from the MindFlow AI DPR (v2.0). This phase covers the
**P0 frontend workflows** against browser-persisted demo data. There is no backend yet.

## Run

```powershell
cd C:\Users\mahes\Documents\Mindflow\frontend
npm install
npm run dev        # http://localhost:5173
```

```powershell
npm run typecheck  # tsc --noEmit
npm test           # vitest (time zones, recurrence, editor docs, demo AI, import validation)
npm run build      # typecheck + production build into dist/ (landing page prerendered into index.html, app shell in app.html)
npm run preview    # serve the production build
```

Sign in with **Continue with demo account** (any email/password also works; passwords are never stored).

## Structure

```
src/
  app/            entry, router, providers (theme + demo reminder delivery)
  components/
    layout/       Shell, Sidebar (mobile drawer), Page, Logo
    ui/           Button, Dialog, Form, Display (Panel/EmptyState/Badge), Menu, Toast, focus trap
  features/
    auth/ dashboard/ notes/ search/ tasks/ calendar/ reminders/ notifications/ assistant/ settings/
  data/           types, store (localStorage), repository (ALL writes), selectors, hooks,
                  time + schedule (time zones, recurrence), editorDoc, exporters, seed
  styles/         theme tokens (light/dark/high-contrast) + editor styles
```

Rules of the road:
- UI reads state through `data/hooks.ts` and writes only through `data/repository.ts`. To add the FastAPI backend,
  replace the repository/store internals with HTTP calls (same function names; they become async).
- Notes, tasks, events and reminders have stable UUIDs; every view references the same records.
- Tasks created from a note store `noteId` + `sourceBlockId`; the editor assigns a stable `blockId` to every block.

## Demo / simulated in this phase

- Auth: demo session only, no passwords.
- AI assistant: deterministic rules (`features/assistant/demoAi.ts`), labelled "Simulated". It only proposes; nothing is
  created until the user confirms.
- Reminder/notification delivery: simulated in-app while the app is open. No FCM, service worker or background worker.
- Persistence: `localStorage` (single browser, ~5 MB).
- Not built (later phases): backend, real auth, semantic search/RAG, file upload, voice, P1/P2 features.
