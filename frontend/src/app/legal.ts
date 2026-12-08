/** Public legal pages: prerendered, and rendered without the application chunk, auth, backend or realtime. */
export const LEGAL_PATHS = ['/privacy-policy', '/terms-and-conditions'] as const

export const legalPath = (pathname: string): string | null => {
  const p = pathname.replace(/\/+$/, '') || '/'
  return (LEGAL_PATHS as readonly string[]).includes(p) ? p : null
}

export const loadLegal = () => import('../features/legal/LegalPages')
