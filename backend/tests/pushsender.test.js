// The REAL web-push sender (VAPID signing + RFC 8291 encryption) talking to a local HTTPS stand-in for a browser push service.
// It proves what no fake sender can: the VAPID JWT is valid for the public key, the payload is decryptable only by the
// subscriber, and the worker maps 201 / 429 / 503 / 410 responses to the right outcomes. No real push service is contacted.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createECDH, createHmac, createPublicKey, createVerify, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:https'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as webpush from 'web-push'
import { bootDb, addAuthUser } from './pgHarness.js'
import { makePushSender } from '../src/pushsender.js'
import { runPass } from '../src/pushworker.js'

const b64u = (b) => Buffer.from(b).toString('base64url')
const unb64u = (s) => Buffer.from(s, 'base64url')

let openssl = true
let dir, server, port, db, user
const vapid = webpush.generateVAPIDKeys() // test-only pair, never stored anywhere
const subscriber = createECDH('prime256v1'); subscriber.generateKeys()
const authSecret = randomBytes(16)
let script = () => ({ status: 201 })
const seen = []

/** RFC 8291 aes128gcm decryption with the subscriber's private key. */
function decrypt(body) {
  const salt = body.subarray(0, 16), idlen = body[20], asPub = body.subarray(21, 21 + idlen), data = body.subarray(21 + idlen)
  const ecdh = subscriber.computeSecret(asPub)
  const ikm = Buffer.from(hkdfSync('sha256', ecdh, authSecret, Buffer.concat([Buffer.from('WebPush: info\0'), subscriber.getPublicKey(), asPub]), 32))
  const cek = Buffer.from(hkdfSync('sha256', ikm, salt, 'Content-Encoding: aes128gcm\0', 16))
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, 'Content-Encoding: nonce\0', 12))
  const d = createDecipheriv('aes-128-gcm', cek, nonce)
  d.setAuthTag(data.subarray(data.length - 16))
  const plain = Buffer.concat([d.update(data.subarray(0, data.length - 16)), d.final()])
  return JSON.parse(plain.subarray(0, plain.lastIndexOf(0x02)).toString('utf8'))
}

/** Verifies the ES256 VAPID JWT against the public key (what a real push service does before accepting). */
function verifyVapid(header, endpoint) {
  const m = /^vapid t=([^,]+), k=(.+)$/.exec(header ?? '')
  assert.ok(m, 'Authorization is a vapid header')
  const [h, p, sig] = m[1].split('.')
  assert.equal(m[2], vapid.publicKey, 'k is the application server public key')
  const pubDer = Buffer.concat([Buffer.from('3059301306072a8648ce3d020106082a8648ce3d030107034200', 'hex'), unb64u(vapid.publicKey)])
  const v = createVerify('SHA256').update(`${h}.${p}`)
  assert.ok(v.verify({ key: createPublicKey({ key: pubDer, format: 'der', type: 'spki' }), dsaEncoding: 'ieee-p1363' }, unb64u(sig)), 'JWT signature valid')
  const claims = JSON.parse(unb64u(p).toString())
  assert.equal(claims.aud, new URL(endpoint).origin)
  assert.equal(claims.sub, 'mailto:ops@example.test')
  assert.ok(claims.exp * 1000 > Date.now() && claims.exp * 1000 - Date.now() <= 24 * 3600_000, 'exp within 24 h')
}

before(async () => {
  try { execFileSync('openssl', ['version'], { stdio: 'ignore' }) } catch { openssl = false; return }
  dir = mkdtempSync(join(tmpdir(), 'mf-push-'))
  execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-keyout', join(dir, 'k.pem'), '-out', join(dir, 'c.pem'), '-subj', '/CN=localhost', '-days', '1'], { stdio: 'ignore' })
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0' // test process only: the stand-in uses a throw-away self-signed certificate
  server = createServer({ key: readFileSync(join(dir, 'k.pem')), cert: readFileSync(join(dir, 'c.pem')) }, (req, res) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      const rec = { url: req.url, headers: req.headers, body: Buffer.concat(chunks) }
      seen.push(rec)
      const out = script(rec)
      res.writeHead(out.status, { 'content-type': 'text/plain' }); res.end('x')
    })
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  port = server.address().port
  db = await bootDb()
  user = await addAuthUser(db, 'real-sender@example.test')
  await db.query('insert into public.push_subscriptions (user_id, endpoint, p256dh, auth) values ($1, $2, $3, $4)', [user.id, `https://127.0.0.1:${port}/push/abc`, b64u(subscriber.getPublicKey()), b64u(authSecret)])
})
after(() => { server?.close(); server?.closeAllConnections?.(); if (dir) rmSync(dir, { recursive: true, force: true }) })

const sender = () => makePushSender({ publicKey: vapid.publicKey, privateKey: vapid.privateKey, subject: 'mailto:ops@example.test' })
const adapter = () => ({ query: (s, p) => db.query(s, p) })
const T0 = Date.parse('2026-06-01T10:00:00Z')
const addReminder = async (title) => (await db.query(`insert into public.reminders (workspace_id, title, schedule_local, timezone, repeat, channel, next_fire_at) values ($1, $2, '2026-06-01T14:30', 'Asia/Kolkata', 'none', 'web_push', '2026-06-01T09:00:00Z') returning id`, [user.workspaceId, title])).rows[0].id
const stateOf = async (rid) => (await db.query('select state, attempt_count, last_error from public.reminder_occurrences where reminder_id = $1', [rid])).rows[0]

test('rejects a malformed key pair before any network call', (t) => {
  if (!openssl) return t.skip('openssl not available')
  assert.throws(() => makePushSender({ publicKey: 'short', privateKey: 'short', subject: 'mailto:a@b.test' }))
  assert.throws(() => makePushSender({ publicKey: vapid.publicKey, privateKey: vapid.privateKey, subject: 'not-a-subject' }))
})

test('a due reminder is delivered with a valid VAPID signature and a payload only the subscriber can decrypt', async (t) => {
  if (!openssl) return t.skip('openssl not available')
  script = () => ({ status: 201 })
  const rid = await addReminder('Pay <rent> & "deposit"')
  const stats = await runPass({ db: adapter(), sender: sender(), now: T0 })
  assert.equal(stats.sent, 1)
  const req = seen.at(-1)
  assert.equal(req.url, '/push/abc')
  assert.equal(req.headers['content-encoding'], 'aes128gcm')
  assert.ok(Number(req.headers.ttl) > 0)
  verifyVapid(req.headers.authorization, `https://127.0.0.1:${port}/push/abc`)
  const payload = decrypt(req.body)
  assert.equal(payload.title, 'Pay <rent> & "deposit"')
  assert.equal(payload.url, '/reminders')
  const inbox = await db.query('select n.id from public.notifications n join public.reminder_occurrences o on o.id = n.occurrence_id where o.reminder_id = $1', [rid])
  assert.equal(payload.tag, inbox.rows[0].id, 'tag = notification id (one per occurrence), so the service worker replaces rather than stacks duplicates')
  assert.equal((await stateOf(rid)).state, 'provider_accepted')
  assert.doesNotMatch(req.body.toString('latin1'), /Pay|rent|deposit/, 'the title is not readable on the wire')
})

test('duplicate prevention: another pass and a second worker send nothing more', async (t) => {
  if (!openssl) return t.skip('openssl not available')
  const before = seen.length
  await runPass({ db: adapter(), sender: sender(), now: T0 + 60_000 })
  await runPass({ db: adapter(), sender: sender(), now: T0 + 120_000 })
  assert.equal(seen.length, before)
})

test('503 then 429 are retried with back-off and finally delivered; the inbox entry exists throughout', async (t) => {
  if (!openssl) return t.skip('openssl not available')
  const codes = [503, 429, 201]
  script = () => ({ status: codes.shift() })
  const rid = await addReminder('Retry over HTTP')
  let now = T0 + 3600_000
  await runPass({ db: adapter(), sender: sender(), now })
  assert.deepEqual({ ...(await stateOf(rid)) }, { state: 'dispatching', attempt_count: 1, last_error: 'retry_503' })
  now += 30_000
  await runPass({ db: adapter(), sender: sender(), now })
  assert.equal((await stateOf(rid)).last_error, 'retry_503', 'not retried before the back-off elapses')
  now += 2 * 60_000
  await runPass({ db: adapter(), sender: sender(), now })
  assert.equal((await stateOf(rid)).last_error, 'retry_429')
  const n = await db.query('select push_state from public.notifications where occurrence_id = (select id from public.reminder_occurrences where reminder_id = $1)', [rid])
  assert.deepEqual(n.rows, [{ push_state: 'pending' }], 'in the inbox at once; the device push is still being retried')
  now += 5 * 60_000
  await runPass({ db: adapter(), sender: sender(), now })
  assert.equal((await stateOf(rid)).state, 'provider_accepted')
})

test('410 Gone removes the dead subscription and marks the reminder missed', async (t) => {
  if (!openssl) return t.skip('openssl not available')
  script = () => ({ status: 410 })
  const rid = await addReminder('Gone device')
  await runPass({ db: adapter(), sender: sender(), now: T0 + 6 * 3600_000 })
  assert.equal((await stateOf(rid)).state, 'missed')
  const left = await db.query('select 1 from public.push_subscriptions')
  assert.equal(left.rows.length, 0)
})
