-- =====================================================================================
-- MindFlow AI — FUTURE tables (described in the DPR, NOT used by the current website).
-- Apply AFTER schema.sql. Nothing in frontend/ reads or writes these yet.
-- =====================================================================================

-- Note history / restore (DPR: P1 version history). Today only a `revision` counter exists on notes.
create table public.note_versions (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  note_id      uuid not null,
  revision     integer not null,
  title        text not null,
  content_json jsonb not null,
  created_by   uuid references auth.users (id) on delete set null,
  created_at   timestamptz not null default now(),
  unique (note_id, revision),
  foreign key (workspace_id, note_id) references public.notes (workspace_id, id) on delete cascade
);

-- File attachments (DPR: uploads). Object bytes live in Supabase Storage; this row is the metadata.
create table public.files (
  id             uuid primary key default gen_random_uuid(),
  workspace_id   uuid not null references public.workspaces (id) on delete cascade,
  note_id        uuid,
  storage_path   text not null unique,
  file_name      text not null,
  mime_type      text not null,
  size_bytes     bigint not null check (size_bytes >= 0),
  sha256         text,
  scan_status    text not null default 'pending' check (scan_status in ('pending', 'clean', 'infected', 'failed')),
  uploaded_by    uuid references auth.users (id) on delete set null,
  created_at     timestamptz not null default now(),
  unique (workspace_id, id),
  foreign key (workspace_id, note_id) references public.notes (workspace_id, id) on delete set null (note_id)
);

-- Real push delivery (DPR Ch.05: FCM). The demo only simulates delivery in the open tab.
create table public.push_devices (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users (id) on delete cascade,
  platform     text not null check (platform in ('web', 'android', 'ios')),
  token        text not null unique,
  user_agent   text,
  last_seen_at timestamptz not null default now(),
  revoked_at   timestamptz,
  created_at   timestamptz not null default now()
);
create index push_devices_user_idx on public.push_devices (user_id) where revoked_at is null;

-- Transactional outbox: side effects (notify, index, embed) are written in the same transaction as the change.
create table public.outbox_events (
  id           bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  topic        text not null,
  payload      jsonb not null,
  status       text not null default 'pending' check (status in ('pending', 'processing', 'done', 'dead')),
  attempts     integer not null default 0,
  available_at timestamptz not null default now(),
  created_at   timestamptz not null default now()
);
create index outbox_pending_idx on public.outbox_events (available_at) where status in ('pending', 'processing');

-- Audit trail of sensitive actions (DPR Ch.09).
create table public.audit_log (
  id           bigint generated always as identity primary key,
  workspace_id uuid references public.workspaces (id) on delete set null,
  actor_id     uuid references auth.users (id) on delete set null,
  action       text not null,
  entity_type  text,
  entity_id    uuid,
  detail       jsonb not null default '{}',
  created_at   timestamptz not null default now()
);
create index audit_ws_idx on public.audit_log (workspace_id, created_at desc);

-- Per-call AI telemetry & cost (DPR Ch.06). Only meaningful once a real model is called.
create table public.ai_runs (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid not null references public.workspaces (id) on delete cascade,
  message_id    uuid,
  model         text not null,
  input_tokens  integer,
  output_tokens integer,
  latency_ms    integer,
  cloud         boolean not null default false,
  created_at    timestamptz not null default now(),
  foreign key (workspace_id, message_id) references public.ai_messages (workspace_id, id) on delete set null (message_id)
);

-- Semantic search / RAG (DPR P1/P2). Needs the pgvector extension (enabled by default on Supabase: Database > Extensions).
create extension if not exists vector;
create table public.note_chunks (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  note_id      uuid not null,
  chunk_index  integer not null,
  block_id     text,
  content      text not null,
  embedding    vector(1536),
  note_revision integer not null,                 -- re-embed when notes.revision moves on
  unique (note_id, chunk_index),
  foreign key (workspace_id, note_id) references public.notes (workspace_id, id) on delete cascade
);
create index note_chunks_embedding_idx on public.note_chunks using hnsw (embedding vector_cosine_ops);

alter table public.note_versions enable row level security;
alter table public.files         enable row level security;
alter table public.push_devices  enable row level security;
alter table public.outbox_events enable row level security;   -- no policy: service role only
alter table public.audit_log     enable row level security;   -- no policy: service role only
alter table public.ai_runs       enable row level security;
alter table public.note_chunks   enable row level security;
create policy note_versions_m on public.note_versions for all to authenticated using (public.is_workspace_member(workspace_id)) with check (public.is_workspace_member(workspace_id));
create policy files_m         on public.files         for all to authenticated using (public.is_workspace_member(workspace_id)) with check (public.is_workspace_member(workspace_id));
create policy ai_runs_m       on public.ai_runs       for select to authenticated using (public.is_workspace_member(workspace_id));
create policy note_chunks_m   on public.note_chunks   for select to authenticated using (public.is_workspace_member(workspace_id));
create policy push_devices_own on public.push_devices for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
