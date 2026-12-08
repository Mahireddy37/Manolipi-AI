// All configuration comes from environment variables (root .env, loaded with `node --env-file`).
// The service-role key is deliberately NOT read: every data access uses the signed-in user's own JWT so
// Postgres Row Level Security is the final authority on what the assistant can see.

const real = (v) => typeof v === 'string' && v.trim() !== '' && !/[<>]/.test(v)
const int = (v, d, min, max) => {
  const n = Number.parseInt(v ?? '', 10)
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : d
}

const PROVIDER_DEFAULTS = {
  anthropic: { baseUrl: 'https://api.anthropic.com', model: 'claude-haiku-5-5' },
  // OpenAI-compatible chat/completions: Google Gemini (free tier), Groq (free tier), OpenRouter ":free" models, Ollama...
  openai: { baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-2.0-flash' },
}

export function loadConfig(env = process.env) {
  const provider = (env.LLM_PROVIDER || (real(env.ANTHROPIC_API_KEY) && !real(env.LLM_API_KEY) ? 'anthropic' : 'openai')).toLowerCase()
  if (!PROVIDER_DEFAULTS[provider]) throw new Error(`LLM_PROVIDER must be one of: ${Object.keys(PROVIDER_DEFAULTS).join(', ')}`)
  const apiKey = real(env.LLM_API_KEY) ? env.LLM_API_KEY : provider === 'anthropic' && real(env.ANTHROPIC_API_KEY) ? env.ANTHROPIC_API_KEY : ''
  const supabaseUrl = (env.SUPABASE_URL || '').replace(/\/+$/, '')
  const missing = []
  if (!real(supabaseUrl)) missing.push('SUPABASE_URL')
  if (!real(env.SUPABASE_ANON_KEY)) missing.push('SUPABASE_ANON_KEY')
  if (!apiKey) missing.push(provider === 'anthropic' ? 'ANTHROPIC_API_KEY (or LLM_API_KEY)' : 'LLM_API_KEY')
  const d = PROVIDER_DEFAULTS[provider]
  return {
    missing,
    appEnv: env.APP_ENV || 'development',
    port: int(env.PORT, 8000, 1, 65535),
    trustProxy: env.TRUST_PROXY === '1', // set only when exactly one reverse proxy sits in front (it appends the client IP to X-Forwarded-For)
    corsOrigins: (env.CORS_ORIGIN || 'http://localhost:5173').split(',').map((s) => s.trim()).filter(Boolean),
    supabaseUrl,
    anonKey: env.SUPABASE_ANON_KEY || '',
    // Web Push from the backend (optional; see src/push.js). DATABASE_URL is used only by the push worker, never by the assistant.
    push: {
      databaseUrl: real(env.DATABASE_URL) ? env.DATABASE_URL : '',
      vapidPublicKey: real(env.VAPID_PUBLIC_KEY) ? env.VAPID_PUBLIC_KEY : '',
      vapidPrivateKey: real(env.VAPID_PRIVATE_KEY) ? env.VAPID_PRIVATE_KEY : '',
      vapidSubject: real(env.VAPID_SUBJECT) ? env.VAPID_SUBJECT : '',
      workerSecret: real(env.PUSH_WORKER_SECRET) && env.PUSH_WORKER_SECRET.length >= 24 ? env.PUSH_WORKER_SECRET : '',
    },
    llm: {
      provider,
      apiKey,
      baseUrl: (env.LLM_BASE_URL || d.baseUrl).replace(/\/+$/, ''),
      model: env.LLM_MODEL || d.model,
      maxTokens: int(env.LLM_MAX_TOKENS, 1024, 64, 8192),
      timeoutMs: int(env.LLM_TIMEOUT_MS, 30000, 2000, 120000),
      retries: int(env.LLM_MAX_RETRIES, 2, 0, 4),
    },
    limits: {
      perMinute: int(env.AI_RATE_PER_MINUTE, 12, 1, 600),
      perDay: int(env.AI_RATE_PER_DAY, 300, 1, 100000),
      maxConcurrentPerUser: int(env.AI_MAX_CONCURRENT, 2, 1, 10),
      ipPerMinute: int(env.AI_IP_RATE_PER_MINUTE, 120, 1, 6000),
      maxMessageChars: int(env.AI_MAX_MESSAGE_CHARS, 4000, 100, 20000),
      maxContextChars: int(env.AI_MAX_CONTEXT_CHARS, 14000, 2000, 60000),
      historyMessages: int(env.AI_HISTORY_MESSAGES, 8, 0, 30),
      understand: int(env.AI_QUERY_UNDERSTANDING, 1, 0, 1), // 1 = rewrite the question (spelling, synonyms, follow-ups) with one short LLM call
    },
  }
}

/** Strings that must never reach logs, responses or the model. */
export const secretValues = (cfg) => [cfg.llm.apiKey, cfg.anonKey, cfg.push?.databaseUrl, cfg.push?.vapidPrivateKey, cfg.push?.workerSecret].filter((s) => s && s.length > 8)
