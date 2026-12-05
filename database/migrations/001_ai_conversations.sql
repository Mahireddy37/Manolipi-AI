-- 001: persistent AI conversations (additive; no existing column or table is changed destructively).
-- Reuses ai_messages / ai_proposals. Run once: `npm --prefix backend run migrate`.

create table if not exists public.ai_conversations (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id      uuid not null references auth.users (id) on delete cascade,
  title        text not null default 'New chat' check (char_length(btrim(title)) between 1 and 200),
  pinned       boolean not null default false,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (workspace_id, id)
);
create index if not exists ai_conversations_user_idx on public.ai_conversations (user_id, pinned desc, updated_at desc);

alter table public.ai_messages add column if not exists conversation_id uuid;
-- Validated sources shown under an answer ([{ref,kind,id,title,snippet,noteId,blockId}]) and run diagnostics.
alter table public.ai_messages add column if not exists meta jsonb not null default '{}'::jsonb;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'ai_messages_conversation_fk') then
    alter table public.ai_messages add constraint ai_messages_conversation_fk
      foreign key (workspace_id, conversation_id) references public.ai_conversations (workspace_id, id) on delete cascade;
  end if;
end $$;
create index if not exists ai_messages_conv_idx on public.ai_messages (conversation_id, created_at);

alter table public.ai_conversations enable row level security;
drop policy if exists ai_conversations_own on public.ai_conversations;
create policy ai_conversations_own on public.ai_conversations for all to authenticated
  using (user_id = (select auth.uid()) and public.is_workspace_member(workspace_id))
  with check (user_id = (select auth.uid()) and public.is_workspace_member(workspace_id));

-- Chats are private to their author even if a workspace is later shared: restrictive policies AND with the
-- existing workspace-member policy.
drop policy if exists ai_messages_author_only on public.ai_messages;
create policy ai_messages_author_only on public.ai_messages as restrictive for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

grant select, insert, update, delete on public.ai_conversations to authenticated;

create or replace trigger ai_conversations_updated before update on public.ai_conversations
  for each row execute function public.set_updated_at();
