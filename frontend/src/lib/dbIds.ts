// Local records may carry non-UUID ids (seed data uses "note-welcome"). Postgres needs UUIDs, so every local id maps
// deterministically to a UUID (v5 over a fixed namespace). Real UUIDs map to themselves, so ids created by the
// assistant backend and by crypto.randomUUID() stay identical on both sides.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const NAMESPACE = '6f1d2a56-0c63-4d0e-9a54-5a7f6b0b3c11'

let scope = ''
/** Namespaces legacy ids per workspace so two users never generate the same row id (which RLS would reject). */
export function setIdScope(workspaceId: string) {
  if (scope !== workspaceId) { scope = workspaceId; forward.clear(); reverse.clear() }
}

const forward = new Map<string, string>()
const reverse = new Map<string, string>()

const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('')
const bytes = (u: string) => Uint8Array.from(u.replace(/-/g, '').match(/../g)!.map((h) => parseInt(h, 16)))

export const isUuid = (s: string) => UUID.test(s)

export async function toDbId(local: string): Promise<string> {
  if (isUuid(local)) return local.toLowerCase()
  const hit = forward.get(local)
  if (hit) return hit
  const ns = bytes(NAMESPACE)
  const name = new TextEncoder().encode(`${scope}:${local}`)
  const buf = new Uint8Array(ns.length + name.length)
  buf.set(ns)
  buf.set(name, ns.length)
  const h = new Uint8Array(await crypto.subtle.digest('SHA-1', buf)).slice(0, 16)
  h[6] = (h[6] & 0x0f) | 0x50
  h[8] = (h[8] & 0x3f) | 0x80
  const x = hex(h)
  const id = `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`
  forward.set(local, id)
  reverse.set(id, local)
  return id
}

/** Local id for a database id (falls back to the id itself, which is right for UUID-native records). */
export function toLocalId(dbId: string): string {
  return reverse.get(dbId.toLowerCase()) ?? dbId
}
