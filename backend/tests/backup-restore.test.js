import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { decrypt, encrypt, exportSnapshot, restoreSnapshot, countAll } from '../scripts/lib/backup-core.js'
import { addAuthUser, asUser, bootDb } from './pgHarness.js'

let src, dst, A, B, snap
before(async () => {
  src = await bootDb()
  A = await addAuthUser(src, 'alice@example.test')
  B = await addAuthUser(src, 'bob@example.test')
  await src.query("update auth.users set encrypted_password = 'hash-a' where id = $1", [A.id])
  await asUser(src, A.id, async (q) => {
    await q("insert into public.folders (workspace_id, name) values ($1, 'F')", [A.workspaceId])
    await q("insert into public.notes (workspace_id, title, plain_text, content_json) values ($1, 'Note ünï 日本', 'body text', '{\"type\":\"doc\",\"content\":[{\"type\":\"paragraph\"}]}')", [A.workspaceId])
    await q("insert into public.tasks (workspace_id, title, status, completed_at) values ($1, 'Done task', 'completed', now())", [A.workspaceId])
    await q("insert into public.calendar_events (workspace_id, title, all_day, start_date, end_date) values ($1, 'E', true, '2030-01-01', '2030-01-02')", [A.workspaceId])
    await q("insert into public.reminders (workspace_id, title, schedule_local, timezone, repeat) values ($1, 'R', '2030-01-01 09:00', 'Asia/Kolkata', 'weekdays')", [A.workspaceId])
    await q("insert into public.ai_conversations (workspace_id, user_id, title) values ($1, $2, 'chat')", [A.workspaceId, A.id])
  })
  await asUser(src, B.id, (q) => q("insert into public.tasks (workspace_id, title) values ($1, 'Bob task')", [B.workspaceId]))
  await src.query("insert into public.calendar_holidays (holiday_date, name, category, country, source_name, verification_status, dedupe_key) values ('2030-01-26','Republic Day','public_holiday','IN','t','official','k')")
  snap = await exportSnapshot(src)
  dst = await bootDb() // a separate, empty database
})
after(async () => { await src.close(); await dst.close() })

describe('backup file', () => {
  it('captures data, auth dependencies, policies, grants and a manifest', () => {
    assert.equal(snap.tables.notes.length, 1)
    assert.equal(snap.tables.tasks.length, 2)
    assert.equal(snap.authUsers.length, 2)
    assert.ok(snap.schema.policies.length > 20)
    assert.ok(snap.schema.rls.every((r) => r.rowsecurity || r.tablename === '_mindflow_migrations'))
    assert.equal(snap.manifest.notes.count, 1)
    assert.match(snap.files, /Storage/)
  })
  it('is encrypted: plaintext never appears, a wrong passphrase or a tampered file fails', () => {
    const plain = Buffer.from(JSON.stringify(snap))
    const enc = encrypt(plain, 'correct horse battery')
    assert.ok(!enc.includes(Buffer.from('Alice')) && !enc.includes(Buffer.from('hash-a')))
    assert.deepEqual(decrypt(enc, 'correct horse battery'), plain)
    assert.throws(() => decrypt(enc, 'wrong passphrase!!'), /Wrong passphrase/)
    const bad = Buffer.from(enc); bad[bad.length - 1] ^= 1
    assert.throws(() => decrypt(bad, 'correct horse battery'), /Wrong passphrase|modified/)
    assert.throws(() => encrypt(plain, 'short'), /at least 12/)
  })
})

describe('restore into a separate empty database', () => {
  it('restores every table completely and accurately (counts and content hashes)', async () => {
    const restored = JSON.parse(decrypt(encrypt(Buffer.from(JSON.stringify(snap)), 'correct horse battery'), 'correct horse battery'))
    const report = await restoreSnapshot(dst, restored)
    const bad = report.filter((r) => !r.match)
    assert.deepEqual(bad, [], 'all tables must match')
    assert.ok(report.length > 15)
    assert.equal(report.find((r) => r.table === 'notes').restored, 1)
    assert.equal(report.find((r) => r.table === 'auth.users').restored, 2)
  })
  it('the restored database enforces the same isolation (RLS and privileges survive)', async () => {
    const mine = await asUser(dst, A.id, (q) => q('select title from public.notes'))
    assert.deepEqual(mine.rows.map((r) => r.title), ['Note ünï 日本'])
    const theirs = await asUser(dst, B.id, (q) => q('select count(*)::int c from public.notes'))
    assert.equal(theirs.rows[0].c, 0)
    const bob = await asUser(dst, B.id, (q) => q('select title from public.tasks'))
    assert.deepEqual(bob.rows.map((r) => r.title), ['Bob task'])
  })
  it('generated and derived columns were recomputed (search works on restored notes)', async () => {
    const r = await asUser(dst, A.id, (q) => q("select count(*)::int c from public.search_notes($1, 'body', 10)", [A.workspaceId]))
    assert.equal(r.rows[0].c, 1)
  })
  it('refuses to restore into a database that already has user data (never overwrites)', async () => {
    await assert.rejects(restoreSnapshot(dst, snap), /not empty/)
    const after = await countAll(dst)
    assert.equal(after.notes, 1, 'the target was left untouched')
  })
  it('the source database is unchanged by the backup', async () => {
    const again = await exportSnapshot(src)
    assert.deepEqual(again.manifest, snap.manifest)
  })
})
