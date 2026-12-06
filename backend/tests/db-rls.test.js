import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { addAuthUser, asUser, bootDb } from './pgHarness.js'

let db, A, B
const rejects = async (p, re = /row-level security|permission denied|violates/i) => assert.rejects(p, re)

before(async () => {
  db = await bootDb()
  A = await addAuthUser(db, 'alice@example.test')
  B = await addAuthUser(db, 'bob@example.test')
  // Alice's data, created through her own session (so every write passes RLS).
  await asUser(db, A.id, async (q) => {
    await q("insert into public.folders (workspace_id, name) values ($1, 'Alice folder')", [A.workspaceId])
    await q("insert into public.notes (workspace_id, title, plain_text) values ($1, 'Alice private note', 'secret')", [A.workspaceId])
    await q("insert into public.tasks (workspace_id, title) values ($1, 'Alice task')", [A.workspaceId])
    await q("insert into public.calendar_events (workspace_id, title, all_day, start_date, end_date) values ($1, 'Alice event', true, '2030-01-01', '2030-01-01')", [A.workspaceId])
    await q("insert into public.reminders (workspace_id, title, schedule_local, timezone) values ($1, 'Alice reminder', '2030-01-01 09:00', 'UTC')", [A.workspaceId])
    await q("insert into public.ai_conversations (workspace_id, user_id, title) values ($1, $2, 'Alice chat')", [A.workspaceId, A.id])
  })
})
after(() => db.close())

const TABLES = ['folders', 'notes', 'tasks', 'calendar_events', 'reminders', 'ai_conversations', 'tags', 'subtasks', 'notifications', 'ai_messages', 'ai_proposals']

describe('signup bootstrap', () => {
  it('creates exactly one profile, settings row and workspace per user, with no demo content', async () => {
    for (const u of [A, B]) {
      assert.ok(u.workspaceId)
      const r = await db.query('select (select count(*) from public.profiles where id=$1)::int p, (select count(*) from public.user_settings where user_id=$1)::int s', [u.id])
      assert.deepEqual(r.rows[0], { p: 1, s: 1 })
    }
    const bob = await db.query('select (select count(*) from public.notes where workspace_id=$1)::int n, (select count(*) from public.tasks where workspace_id=$1)::int t', [B.workspaceId])
    assert.deepEqual(bob.rows[0], { n: 0, t: 0 })
  })
})

describe('two-account isolation (row level security)', () => {
  it('the owner sees her own data', async () => {
    const r = await asUser(db, A.id, (q) => q('select (select count(*) from public.notes)::int n, (select count(*) from public.tasks)::int t, (select count(*) from public.calendar_events)::int e'))
    assert.deepEqual(r.rows[0], { n: 1, t: 1, e: 1 })
  })
  it('another account sees none of it, in any table', async () => {
    for (const t of TABLES) {
      const r = await asUser(db, B.id, (q) => q(`select count(*)::int c from public.${t}`))
      assert.equal(r.rows[0].c, 0, `${t} must be empty for Bob`)
    }
    const v = await asUser(db, B.id, (q) => q('select (select count(*) from public.task_overview)::int a, (select count(*) from public.calendar_items)::int b'))
    assert.deepEqual(v.rows[0], { a: 0, b: 0 }, 'views run with the caller rights')
    const p = await asUser(db, B.id, (q) => q('select id from public.profiles'))
    assert.deepEqual(p.rows.map((r) => r.id), [B.id], 'a user only sees her own profile')
  })
  it('another account cannot update or delete her rows (0 rows affected)', async () => {
    await asUser(db, B.id, async (q) => {
      assert.equal((await q("update public.notes set title='pwned'")).affectedRows, 0)
      assert.equal((await q('delete from public.tasks')).affectedRows, 0)
      assert.equal((await q('update public.workspaces set owner_id = $1 where id = $2', [B.id, A.workspaceId])).affectedRows, 0, 'cannot take over her workspace')
      assert.equal((await q('delete from public.calendar_events')).affectedRows, 0)
    })
    const r = await db.query("select title from public.notes where workspace_id = $1", [A.workspaceId])
    assert.equal(r.rows[0].title, 'Alice private note')
  })
  it('another account cannot insert into her workspace, or impersonate her', async () => {
    await rejects(asUser(db, B.id, (q) => q("insert into public.notes (workspace_id, title) values ($1, 'planted')", [A.workspaceId])))
    await rejects(asUser(db, B.id, (q) => q("insert into public.tasks (workspace_id, title) values ($1, 'planted')", [A.workspaceId])))
    await rejects(asUser(db, B.id, (q) => q("insert into public.ai_conversations (workspace_id, user_id, title) values ($1, $2, 'x')", [A.workspaceId, A.id])))
    await rejects(asUser(db, B.id, (q) => q("insert into public.workspace_members (workspace_id, user_id, role) values ($1, $2, 'owner')", [A.workspaceId, B.id])))
  })
  it('a user cannot move her own row into someone else\'s workspace', async () => {
    await asUser(db, B.id, (q) => q("insert into public.notes (workspace_id, title) values ($1, 'bob note')", [B.workspaceId]))
    await rejects(asUser(db, B.id, (q) => q("update public.notes set workspace_id = $1 where title='bob note'", [A.workspaceId])))
  })
  it('chats are private to their author even inside a shared workspace', async () => {
    // Bob is (hypothetically) made a member of Alice's workspace: the restrictive policy must still hide her chats.
    await db.query("insert into public.workspace_members (workspace_id, user_id, role) values ($1, $2, 'editor')", [A.workspaceId, B.id])
    try {
      const seesChat = await asUser(db, B.id, (q) => q('select count(*)::int c from public.ai_conversations'))
      assert.equal(seesChat.rows[0].c, 0)
      const seesNote = await asUser(db, B.id, (q) => q('select count(*)::int c from public.notes where workspace_id=$1', [A.workspaceId]))
      assert.equal(seesNote.rows[0].c, 1, 'shared workspace content is visible (this is what membership means)')
    } finally {
      await db.query('delete from public.workspace_members where workspace_id=$1 and user_id=$2', [A.workspaceId, B.id])
    }
  })
  it('search_notes never returns another account\'s notes', async () => {
    const r = await asUser(db, B.id, (q) => q("select * from public.search_notes($1, 'secret', 10)", [B.workspaceId]))
    assert.equal(r.rows.length, 0)
    const cross = await asUser(db, B.id, (q) => q("select * from public.search_notes($1, 'secret', 10)", [A.workspaceId]))
    assert.equal(cross.rows.length, 0, 'asking for her workspace id returns nothing')
  })
})

describe('anonymous (signed-out) access and privileges', () => {
  it('anon has no privileges on any public table (migration 003) and reads nothing', async () => {
    const g = await db.query("select table_name from information_schema.role_table_grants where grantee='anon' and table_schema='public'")
    assert.deepEqual(g.rows, [])
    for (const t of TABLES) await rejects(asUser(db, null, (q) => q(`select * from public.${t}`)), /permission denied/i)
  })
  it('signed-in users keep CRUD but not TRUNCATE/REFERENCES/TRIGGER, and cannot touch the migrations table', async () => {
    const g = await db.query("select privilege_type from information_schema.role_table_grants where grantee='authenticated' and table_name='notes'")
    assert.deepEqual(g.rows.map((r) => r.privilege_type).sort(), ['DELETE', 'INSERT', 'SELECT', 'UPDATE'])
    await rejects(asUser(db, A.id, (q) => q('truncate public.notes')), /permission denied/i)
    await rejects(asUser(db, A.id, (q) => q('select * from public._mindflow_migrations')), /permission denied/i)
  })
  it('holidays are readable by signed-in users only, and never writable by them', async () => {
    await db.query("insert into public.calendar_holidays (holiday_date, name, category, country, source_name, verification_status, dedupe_key) values ('2030-01-26','Republic Day','public_holiday','IN','test','official','k1')")
    const r = await asUser(db, A.id, (q) => q('select count(*)::int c from public.calendar_holidays'))
    assert.equal(r.rows[0].c, 1)
    await rejects(asUser(db, null, (q) => q('select * from public.calendar_holidays')), /permission denied/i)
    await rejects(asUser(db, A.id, (q) => q("insert into public.calendar_holidays (holiday_date, name, category, country, source_name, verification_status, dedupe_key) values ('2030-01-01','x','festival','IN','t','official','k2')")), /permission denied|row-level/i)
    await rejects(asUser(db, A.id, (q) => q("update public.calendar_holidays set name='hacked'")), /permission denied|row-level/i)
  })
})

describe('every table is covered', () => {
  it('RLS is enabled on every public table', async () => {
    const r = await db.query("select tablename from pg_tables where schemaname='public' and not rowsecurity")
    assert.deepEqual(r.rows.map((x) => x.tablename), ['_mindflow_migrations'], 'only the migrations bookkeeping table is exempt (and has no grants)')
  })
  it('every user-data table has a policy, and no policy is open to anon or public', async () => {
    const t = await db.query("select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' and c.relname not in ('_mindflow_migrations') and not exists (select 1 from pg_policies p where p.schemaname='public' and p.tablename=c.relname)")
    assert.deepEqual(t.rows, [], 'tables with RLS but no policy are unreadable even for owners')
    const open = await db.query("select tablename, policyname from pg_policies where schemaname='public' and (roles::text like '%anon%' or roles::text like '%public%')")
    assert.deepEqual(open.rows, [])
  })
  it('both views use security_invoker', async () => {
    const r = await db.query("select relname, reloptions from pg_class where relkind='v' and relnamespace='public'::regnamespace order by 1")
    for (const v of r.rows) assert.ok(String(v.reloptions).includes('security_invoker=true'), v.relname)
  })
})
