import { PrivacyPolicy } from './PrivacyPolicy'
import { TermsAndConditions } from './TermsAndConditions'

/** The legal-pages chunk: loaded only for /privacy-policy and /terms-and-conditions (see app/Root.tsx). */
export function LegalPage({ path }: { path: string }) {
  return path === '/privacy-policy' ? <PrivacyPolicy /> : <TermsAndConditions />
}
