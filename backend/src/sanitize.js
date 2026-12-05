// Everything read from the workspace is untrusted DATA. These helpers keep it from breaking out of its delimiters
// or smuggling credentials to the model.

const SECRET_PATTERNS = [
  /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, // JWTs / Supabase tokens
  /\bsk-[A-Za-z0-9_-]{16,}/g, // provider secret keys
  /\b(?:AIza|gsk_|ghp_|xox[abp]-)[A-Za-z0-9_-]{16,}/g,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{16,}/gi,
  /\b(password|passwd|pwd|secret|api[_ -]?key|token)\s*[:=]\s*\S{4,}/gi,
]

export function redactSecrets(s) {
  let out = String(s ?? '')
  for (const re of SECRET_PATTERNS) out = out.replace(re, (m, k) => (k ? `${k}: [redacted]` : '[redacted]'))
  return out
}

/** Neutralises angle brackets and our own markers so data cannot forge delimiters, record ids or tags. */
export function neutralize(s) {
  return String(s ?? '').replace(/[<>]/g, (c) => (c === '<' ? '‹' : '›')).replace(/\[(?=[STERCUD]\d+\])/g, '(')
}

export function clean(s, max) {
  const t = neutralize(redactSecrets(s)).replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').trim()
  return t.length > max ? `${t.slice(0, max - 1)}…` : t
}

export const oneLine = (s, max) => clean(s, max).replace(/\s*\n\s*/g, ' ')
