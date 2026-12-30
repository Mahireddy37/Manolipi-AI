import { useEffect, useRef } from 'react'
import { useLocation } from 'react-router-dom'

/**
 * True on "/" right after a signed-in page loses its session (Sign out here or in another tab, or a revoked session), until
 * the visitor has left "/". Such a page goes to Login instead of flashing the public landing page.
 */
export function useJustSignedOut(signedIn: boolean): boolean {
  const was = useRef(signedIn)
  const { pathname } = useLocation()
  useEffect(() => {
    if (signedIn) was.current = true
    else if (pathname !== '/') was.current = false
  }, [signedIn, pathname])
  return !signedIn && was.current && pathname === '/'
}
