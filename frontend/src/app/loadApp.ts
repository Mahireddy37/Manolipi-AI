/**
 * The signed-in application (auth, Supabase, sync, every workspace page) lives in its own chunk, so the public landing page
 * never downloads or starts any of it. Calling this early (e.g. when a visitor points at "Sign in") only warms the chunk.
 */
export const loadApp = () => import('./App')
