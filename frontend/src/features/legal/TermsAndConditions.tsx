import { Link } from 'react-router-dom'
import { LegalLayout, type LegalSection } from './LegalLayout'
import { LEGAL, OWNER_TODO } from './legalInfo'

const Todo = ({ what }: { what: string }) => <p className="legal-todo"><strong>{what}:</strong> {OWNER_TODO}</p>

const sections: LegalSection[] = [
  {
    id: 'acceptance', title: 'Introduction and Acceptance of Terms', body: (
      <>
        <p>These Terms and Conditions ("Terms") govern your use of the Manolipi website and web application (the "Service"), a personal productivity workspace for notes, tasks, a calendar, reminders and an AI assistant.</p>
        {LEGAL.operator ? <p>The Service is operated by {LEGAL.operator} ("we", "us").</p> : <Todo what="Legal name of the operator of Manolipi" />}
        <p>By creating an account or using the Service, you agree to these Terms and to our <Link to="/privacy-policy">Privacy Policy</Link>. If you do not agree, do not use the Service.</p>
      </>
    ),
  },
  {
    id: 'eligibility', title: 'Eligibility', body: (
      <p>You must be at least {LEGAL.minimumAge} years old and able to form a binding contract under applicable law to use the Service.</p>
    ),
  },
  {
    id: 'account', title: 'Account Registration and Security', body: (
      <>
        <p>You must give a valid email address and keep your account information accurate. You are responsible for keeping your password confidential and for activity under your account.</p>
        <p>Tell us promptly if you suspect unauthorised access to your account. Sign out on devices you share with others.</p>
      </>
    ),
  },
  {
    id: 'permitted-use', title: 'Permitted Use', body: (
      <p>We grant you a personal, limited, non-exclusive, non-transferable and revocable right to use the Service to organise your own notes, tasks, events and reminders, in line with these Terms and applicable law.</p>
    ),
  },
  {
    id: 'responsibilities', title: 'User Responsibilities', body: (
      <ul>
        <li>Keep your own copies of important information. You can export your workspace from Settings at any time.</li>
        <li>Check important dates, times and AI-generated content yourself before relying on them.</li>
        <li>Make sure you have the right to store any content you put in the Service.</li>
        <li>Comply with all laws that apply to your use of the Service.</li>
      </ul>
    ),
  },
  {
    id: 'content', title: 'User Content and Ownership', body: (
      <>
        <p>You keep all rights to the notes, tasks, events, reminders and other content you create ("User Content").</p>
        <p>You give us a limited permission to store, process, transmit and display your User Content only as needed to provide the Service to you, including sending relevant content to our service providers (such as the AI provider, when you use the assistant) as described in the Privacy Policy. This permission ends when your content is deleted, except for copies kept for a limited time in backups.</p>
      </>
    ),
  },
  {
    id: 'ai', title: 'AI-Generated Responses and Limitations', body: (
      <>
        <p>The AI assistant generates answers automatically using a third-party AI model. <strong>AI-generated responses may be inaccurate, incomplete or out of date</strong>, may misread your data, and may present wrong information with confidence.</p>
        <p>Answers are for general productivity help only and are not professional advice (such as medical, legal, financial or safety advice). Verify important information before acting on it. Changes the assistant proposes are applied only when you confirm them.</p>
      </>
    ),
  },
  {
    id: 'notifications', title: 'Notification and Reminder Reliability', body: (
      <>
        <p><strong>Manolipi is a productivity tool, not a guaranteed or emergency reminder service.</strong> Do not rely on it for time-critical, safety-critical, medical or legal deadlines.</p>
        <p>Notifications depend on your browser and device allowing them, your network connection, your operating system's power and focus settings, browser push services run by third parties, and our hosting providers. Notifications may arrive late, more than once in rare cases, or not at all, and some browsers do not support notifications when the browser is fully closed.</p>
      </>
    ),
  },
  {
    id: 'realtime', title: 'Real-Time Synchronization and Connectivity', body: (
      <p>Changes are synchronised between your devices in real time when a connection is available. Synchronisation may be delayed or interrupted by network problems, browser restrictions, or interruptions at our service providers. When the connection returns, the app catches up automatically; in rare cases of simultaneous edits on two devices, the most recent change may replace an earlier one.</p>
    ),
  },
  {
    id: 'prohibited', title: 'Prohibited Activities', body: (
      <>
        <p>You must not:</p>
        <ul>
          <li>use the Service for any unlawful purpose, or to store or share unlawful content;</li>
          <li>try to access another person's account or data, or bypass security or access controls;</li>
          <li>interfere with or overload the Service, including through automated requests beyond normal use;</li>
          <li>reverse engineer, copy or resell the Service, except as permitted by law;</li>
          <li>use the AI assistant to generate content that is harmful, abusive or infringes others' rights; or</li>
          <li>upload malware or other harmful code.</li>
        </ul>
      </>
    ),
  },
  {
    id: 'ip', title: 'Intellectual Property', body: (
      <p>The Service, including its software, design, name and logo, belongs to us or our licensors and is protected by intellectual property laws. These Terms do not give you any rights to them other than the right to use the Service described in section 4.</p>
    ),
  },
  {
    id: 'availability', title: 'Service Availability', body: (
      <p>The Service is provided "as is" and "as available". We aim to keep it running but do not guarantee that it will be uninterrupted, error-free or available at any particular time. We may change, suspend or discontinue features, and may carry out maintenance that temporarily affects availability.</p>
    ),
  },
  {
    id: 'third-parties', title: 'Third-Party Services', body: (
      <p>The Service relies on third-party providers, including Supabase, Vercel, Render, Google (Gemini API) and browser push services. Their availability and practices are outside our control, and your use of features that depend on them may also be subject to their terms.</p>
    ),
  },
  {
    id: 'termination', title: 'Account Termination', body: (
      <>
        <p>You may stop using the Service at any time and ask us to delete your account (see the Privacy Policy). Export any content you want to keep first.</p>
        <p>We may suspend or terminate your access if you seriously or repeatedly breach these Terms, or if required by law, with notice where reasonably possible.</p>
      </>
    ),
  },
  {
    id: 'liability', title: 'Limitation of Liability', body: (
      <>
        <p>To the maximum extent permitted by law, we are not liable for any indirect, incidental, special or consequential loss, or for loss of data, profits or opportunities, arising from your use of or inability to use the Service, including missed or late notifications and inaccurate AI responses.</p>
        <p>Nothing in these Terms excludes liability that cannot be excluded under applicable law.</p>
        <Todo what="Any cap on total liability" />
      </>
    ),
  },
  {
    id: 'changes', title: 'Changes to the Terms', body: (
      <p>We may update these Terms. The "Last updated" date shows when they last changed. For significant changes we will give notice in the app or by email before they take effect. If you keep using the Service after changes take effect, you accept the updated Terms.</p>
    ),
  },
  {
    id: 'law', title: 'Applicable Law', body: (
      <>
        <p>These Terms are governed by the laws of India.</p>
        {LEGAL.jurisdictionCity ? <p>The courts of {LEGAL.jurisdictionCity} have exclusive jurisdiction over any dispute arising from them.</p> : <Todo what="City whose courts have jurisdiction" />}
      </>
    ),
  },
  {
    id: 'contact', title: 'Contact Information', body: (
      <>
        <p>For questions about these Terms, contact:</p>
        {LEGAL.contactEmail ? <p>Email: <a href={`mailto:${LEGAL.contactEmail}`}>{LEGAL.contactEmail}</a></p> : <Todo what="Contact email" />}
      </>
    ),
  },
]

export function TermsAndConditions() {
  return (
    <LegalLayout
      title="Terms and Conditions"
      description="The terms that govern your use of Manolipi."
      effective={LEGAL.effective} updated={LEGAL.updated} sections={sections}
    />
  )
}
