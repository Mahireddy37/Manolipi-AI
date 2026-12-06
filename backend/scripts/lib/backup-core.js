// Logical backup / restore core. Works with any client exposing `query(sql, params) -> { rows }` (pg.Client or PGlite).
//   exportSnapshot(client)   read-only, one transaction snapshot: data of every public table + auth.users + schema metadata
//   encrypt / decrypt        AES-256-GCM, key derived from a passphrase with scrypt (the snapshot holds user data and password hashes)
//   restoreSnapshot(client)  inserts a snapshot into an EMPTY target. It never updates, deletes or truncates anything.
import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from 'node:crypto'

const MAGIC = Buffer.from('MFBAK1')
export const FORMAT = 1
const AUTH_COLS = ['id', 'email', 'raw_user_meta_data', 'email_confirmed_at', 'encrypted_password', 'created_at']

const q = async (c, sql, p) => (await c.query(sql, p)).rows
const ident = (s) => `"${String(s).replace(/"/g, '""')}"`
const stable = (v) => JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]])) : x))
export const hashRows = (rows) => createHash('sha256').update(stable([...rows].map((r) => stable(r)).sort())).digest('hex')

async function tableOrder(c) {
  const tables = (await q(c, "select tablename from pg_tables where schemaname='public' order by 1")).map((r) => r.tablename)
  const deps = await q(c, "select cl.relname child, pr.relname parent from pg_constraint k join pg_class cl on cl.oid=k.conrelid join pg_class pr on pr.oid=k.confrelid where k.contype='f' and cl.relnamespace='public'::regnamespace and pr.relnamespace='public'::regnamespace and cl.relname<>pr.relname")
  const out = []
  const seen = new Set()
  const visit = (t, stack = new Set()) => {
    if (seen.has(t) || stack.has(t)) return
    stack.add(t)
    for (const d of deps.filter((x) => x.child === t)) visit(d.parent, stack)
    seen.add(t)
    out.push(t)
  }
  tables.forEach((t) => visit(t))
  return out
}

const jsonRows = async (c, from) => (await q(c, `select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) as rows from ${from} x`))[0].rows

export async function exportSnapshot(c, { now = new Date() } = {}) {
  await c.query('begin transaction isolation level repeatable read read only')
  try {
    const order = await tableOrder(c)
    const tables = {}
    for (const t of order) tables[t] = await jsonRows(c, `public.${ident(t)}`)
    const authCols = (await q(c, "select column_name from information_schema.columns where table_schema='auth' and table_name='users'")).map((r) => r.column_name)
    const cols = AUTH_COLS.filter((x) => authCols.includes(x))
    const authUsers = await jsonRows(c, `(select ${cols.map(ident).join(',')} from auth.users)`)
    const hasMig = (await q(c, "select to_regclass('public._mindflow_migrations') is not null as has"))[0].has
    const schema = {
      policies: await q(c, "select tablename, policyname, permissive, roles::text, cmd, qual, with_check from pg_policies where schemaname='public' order by 1,2"),
      rls: await q(c, "select tablename, rowsecurity from pg_tables where schemaname='public' order by 1"),
      grants: await q(c, "select table_name, grantee, privilege_type from information_schema.role_table_grants where table_schema='public' order by 1,2,3"),
      migrations: hasMig ? await q(c, 'select name from public._mindflow_migrations order by 1') : [],
    }
    await c.query('commit')
    const manifest = Object.fromEntries([...Object.entries(tables), ['auth.users', authUsers]].map(([t, rows]) => [t, { count: rows.length, sha256: hashRows(rows) }]))
    return { format: FORMAT, createdAt: now.toISOString(), tableOrder: order, authColumns: cols, authUsers, tables, schema, manifest, files: 'none: the app does not use Supabase Storage' }
  } catch (e) {
    await c.query('rollback').catch(() => {})
    throw e
  }
}

export function encrypt(buf, passphrase) {
  if (!passphrase || passphrase.length < 12) throw new Error('BACKUP_PASSPHRASE must be at least 12 characters')
  const salt = randomBytes(16)
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', scryptSync(passphrase, salt, 32), iv)
  const body = Buffer.concat([cipher.update(buf), cipher.final()])
  return Buffer.concat([MAGIC, salt, iv, cipher.getAuthTag(), body])
}
export function decrypt(file, passphrase) {
  if (!file.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('Not an encrypted MindFlow backup')
  const salt = file.subarray(6, 22)
  const iv = file.subarray(22, 34)
  const tag = file.subarray(34, 50)
  const d = createDecipheriv('aes-256-gcm', scryptSync(passphrase, salt, 32), iv)
  d.setAuthTag(tag)
  try { return Buffer.concat([d.update(file.subarray(50)), d.final()]) } catch { throw new Error('Wrong passphrase or the backup file was modified') }
}

/** Row counts of every public table and auth.users (used to prove a target is empty). */
export async function countAll(c) {
  const out = {}
  for (const t of (await q(c, "select tablename from pg_tables where schemaname='public' order by 1")).map((r) => r.tablename)) out[t] = (await q(c, `select count(*)::int n from public.${ident(t)}`))[0].n
  out['auth.users'] = (await q(c, 'select count(*)::int n from auth.users'))[0].n
  return out
}

const generatedCols = async (c, t) => (await q(c, "select column_name from information_schema.columns where table_schema='public' and table_name=$1 and is_generated<>'NEVER'", [t])).map((r) => r.column_name)

/**
 * Restores into a target that already has the schema (schema.sql + migrations) and is EMPTY. Refuses otherwise, so a live
 * database can never be overwritten. Triggers/FKs are suspended only for the duration of the inserts (replica role).
 * Returns a per-table verification report (row count and content hash against the snapshot manifest).
 */
export async function restoreSnapshot(c, snap) {
  if (snap.format !== FORMAT) throw new Error(`Unsupported backup format ${snap.format}`)
  const used = Object.entries(await countAll(c)).filter(([t, n]) => n > 0 && t !== '_mindflow_migrations' && t !== 'calendar_holidays')
  if (used.length) throw new Error(`Refusing to restore: target is not empty (${used.map(([t, n]) => `${t}=${n}`).join(', ')})`)
  await c.query('begin')
  try {
    await c.query("set local session_replication_role = 'replica'")
    const insert = async (target, rows, cols) => {
      if (!rows.length) return
      const list = cols.map(ident).join(',')
      await c.query(`insert into ${target} (${list}) select ${list} from jsonb_populate_recordset(null::${target}, $1::jsonb)`, [JSON.stringify(rows)])
    }
    await insert('auth.users', snap.authUsers, snap.authColumns)
    for (const t of snap.tableOrder) {
      if (t === '_mindflow_migrations') continue
      const rows = snap.tables[t]
      if (!rows.length) continue
      const gen = new Set(await generatedCols(c, t))
      await insert(`public.${ident(t)}`, rows, Object.keys(rows[0]).filter((k) => !gen.has(k)))
    }
    await c.query('commit')
  } catch (e) {
    await c.query('rollback').catch(() => {})
    throw e
  }
  const report = []
  for (const [t, m] of Object.entries(snap.manifest)) {
    if (t === '_mindflow_migrations') continue
    const isAuth = t === 'auth.users'
    const gen = isAuth ? [] : await generatedCols(c, t)
    const clean = (list) => list.map((r) => { const o = { ...r }; gen.forEach((g) => delete o[g]); return o })
    const rows = isAuth
      ? await jsonRows(c, `(select ${snap.authColumns.map(ident).join(',')} from auth.users)`)
      : await jsonRows(c, `public.${ident(t)}`)
    report.push({ table: t, expected: m.count, restored: rows.length, match: rows.length === m.count && hashRows(clean(rows)) === hashRows(clean(isAuth ? snap.authUsers : snap.tables[t])) })
  }
  return report
}
