import { loadEnv, type Plugin } from 'vite'
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const origin = (u?: string) => { try { return u ? new URL(u).origin : '' } catch { return '' } }

/**
 * Production-only Content-Security-Policy, written into index.html as a <meta> tag so it works on any static host
 * (header-based hosts also get X-Frame-Options etc. from public/_headers and vercel.json). connect-src is derived from the
 * build's own env, so the policy allows exactly the Supabase project and the backend this build talks to.
 * Skipped in `vite dev`, where HMR needs inline scripts.
 */
function csp(env: Record<string, string>): Plugin {
  return {
    name: 'mindflow-csp',
    apply: 'build',
    transformIndexHtml(html) {
      // Realtime sync runs over a WebSocket to the same Supabase project, which connect-src does not cover by default.
      const sb = origin(env.VITE_SUPABASE_URL)
      const connect = ["'self'", sb, sb.replace(/^http/, 'ws'), origin(env.VITE_API_BASE_URL)].filter(Boolean).join(' ')
      const policy = [
        "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:", "font-src 'self' data:",
        `connect-src ${connect}`, "worker-src 'self'", "manifest-src 'self'", "object-src 'none'", "base-uri 'self'", "form-action 'self'",
      ].join('; ')
      return html.replace('<meta charset="UTF-8" />', `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${policy}" />`)
    },
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  return {
    plugins: [react(), tailwindcss(), csp(env)],
    server: { port: 5173, host: 'localhost' },
    preview: { port: 4173, host: 'localhost' },
    // The manifest tells scripts/prerender.mjs which chunks app.html should preload; it removes the file afterwards.
    build: {
      manifest: true,
      // Libraries change far less often than the app: in chunks of their own they stay in the browser cache across deploys.
      rolldownOptions: { output: { codeSplitting: { groups: [
        { name: 'supabase', test: /node_modules[\\/]@supabase[\\/]/ },
        { name: 'react', test: /node_modules[\\/](react|react-dom|scheduler|react-router|react-router-dom)[\\/]/ },
      ] } } },
    },
    test: { environment: 'node', include: ['src/**/*.test.ts'] },
  }
})
