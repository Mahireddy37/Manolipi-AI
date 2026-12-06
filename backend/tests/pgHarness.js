// Isolated, in-memory Postgres (PGlite) that loads the REAL schema.sql and migrations on top of a minimal Supabase stand-in.
// Nothing here connects to the production database. Used for RLS / privilege / backup-restore tests.
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm'

const DB = resolve(import.meta.dirname, '../../database')
const STUB = `
create schema if not exists auth;
create table if not exists auth.users (
  id uuid primary key default gen_random_uuid(), email text, raw_user_meta_data jsonb not null default '{}',
  email_confirmed_at timestamptz, encrypted_password text, created_at timestamptz not null default now());
create or replace function auth.uid() returns uuid language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''), (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid $$;
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
end $$;
-- Supabase gives both roles broad default privileges; RLS is what restricts them. Mirror that so the tests are honest.
grant usage on schema public, auth to anon, authenticated;
alter default privileges in schema public grant all on tables to anon, authenticated;
alter default privileges in schema public grant all on functions to anon, authenticated;
create table public._mindflow_migrations (name text primary key, applied_at timestamptz default now());
`

/** Boots a fresh database with the schema and every migration applied (same order as scripts/migrate.js). */
export async function bootDb({ migrations = ['001_ai_conversations.sql', '002_calendar_holidays.sql', '003_harden_grants.sql', '004_push.sql'] } = {}) {
  const db = new PGlite({ extensions: { pg_trgm } })
  await db.exec(STUB)
  await db.exec(await readFile(resolve(DB, 'schema.sql'), 'utf8'))
  await db.exec('grant all on all tables in schema public to anon, authenticated;')
  for (const m of migrations) {
    try { await db.exec(await readFile(resolve(DB, 'migrations', m), 'utf8')) } catch (e) { if (e.code === 'ENOENT') continue; throw e }
  }
  return db
}

export async function addAuthUser(db, email, name = email.split('@')[0]) {
  const r = await db.query("insert into auth.users (email, raw_user_meta_data, email_confirmed_at) values ($1, $2, now()) returning id", [email, JSON.stringify({ name })])
  const id = r.rows[0].id
  const ws = await db.query('select workspace_id from public.workspace_members where user_id = $1', [id])
  return { id, workspaceId: ws.rows[0]?.workspace_id }
}

/** Runs `fn(q)` as a signed-in user (role authenticated + that user's JWT subject), or as `anon` when userId is null. */
export async function asUser(db, userId, fn) {
  await db.exec('begin')
  try {
    await db.exec(`set local role ${userId ? 'authenticated' : 'anon'}`)
    if (userId) await db.query("select set_config('request.jwt.claim.sub', $1, true)", [userId])
    const out = await fn((sql, params) => db.query(sql, params))
    await db.exec('commit')
    return out
  } catch (e) { await db.exec('rollback'); throw e }
}
