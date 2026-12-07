import { useEffect } from 'react'
import './landing.css'
import { AssistantShowcase } from './AssistantShowcase'
import { Faq } from './Faq'
import { Features } from './Features'
import { FinalCta } from './FinalCta'
import { Hero } from './Hero'
import { HowItWorks } from './HowItWorks'
import { LandingFooter } from './LandingFooter'
import { LandingNav } from './LandingNav'
import { ProductPreview } from './ProductPreview'
import { useLandingTheme } from './useLandingTheme'
import { WhyMindFlow } from './WhyMindFlow'

const TITLE = 'MindFlow AI: your AI-powered productivity workspace'
const DESCRIPTION = 'Notes, tasks, reminders, a calendar and an AI assistant that answers from your own data, together in one workspace.'

/** The signed-out home page. Signed-in users never see it: "/" is their dashboard. */
export function LandingPage() {
  const { mode, toggle } = useLandingTheme()

  useEffect(() => {
    const prevTitle = document.title
    document.title = TITLE
    let meta = document.querySelector<HTMLMetaElement>('meta[name="description"]')
    const created = !meta
    if (!meta) { meta = document.createElement('meta'); meta.name = 'description'; document.head.appendChild(meta) }
    const prevDesc = meta.content
    meta.content = DESCRIPTION
    return () => { document.title = prevTitle; if (created) meta!.remove(); else meta!.content = prevDesc }
  }, [])

  return (
    <div className="lp-root min-h-screen bg-bg text-ink">
      <a href="#main" className="sr-only-focusable fixed left-3 top-3 z-50 rounded-md bg-primary px-3 py-1.5 text-sm text-white">Skip to content</a>
      <LandingNav mode={mode} onToggleTheme={toggle} />
      <main id="main">
        <Hero />
        <ProductPreview />
        <Features />
        <AssistantShowcase />
        <HowItWorks />
        <WhyMindFlow />
        <Faq />
        <FinalCta />
      </main>
      <LandingFooter />
    </div>
  )
}
