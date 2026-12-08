import { Link } from 'react-router-dom'
import { LegalLayout, type LegalSection } from './LegalLayout'
import { LEGAL, OWNER_TODO } from './legalInfo'

const Todo = ({ what }: { what: string }) => <p className="legal-todo"><strong>{what}:</strong> {OWNER_TODO}</p>

const contact = (
  <>
    {LEGAL.contactEmail ? <p>Email: <a href={`mailto:${LEGAL.contactEmail}`}>{LEGAL.contactEmail}</a></p> : <Todo what="Contact email" />}
    {LEGAL.grievanceOfficer ? <p>Grievance Officer: {LEGAL.grievanceOfficer}</p> : <Todo what="Grievance Officer name and contact details" />}
  </>
)

const sections: LegalSection[] = [
  {
    id: 'introduction', title: 'Introduction', body: (
      <>
        <p>This Privacy Policy explains how Manolipi ("Manolipi", "we", "us") collects, uses, stores and shares personal information when you use the Manolipi website and web application (the "Service"): a personal workspace for notes, tasks, a calendar, reminders and an AI assistant.</p>
        {LEGAL.operator ? <p>Manolipi is operated by {LEGAL.operator}.</p> : <Todo what="Legal name of the operator of Manolipi" />}
        <p>By creating an account or using the Service you acknowledge this Policy. Please also read our <Link to="/terms-and-conditions">Terms and Conditions</Link>.</p>
      </>
    ),
  },
  {
    id: 'information-we-collect', title: 'Information We Collect', body: (
      <>
        <p>We collect only what the Service needs to work:</p>
        <ul>
          <li><strong>Account information:</strong> your email address, a display name if you give one, your time zone, and your password (stored only in hashed form by our authentication provider).</li>
          <li><strong>Workspace content:</strong> the notes, folders, tags, tasks, subtasks, calendar events, reminders and AI assistant conversations you create.</li>
          <li><strong>Settings:</strong> your appearance, accessibility, AI assistant and notification preferences.</li>
          <li><strong>Notification data:</strong> if you turn on browser notifications, a push subscription for that browser (see section 9) and a history of the notifications sent to you.</li>
          <li><strong>Technical information:</strong> our hosting providers process standard request information such as IP address, browser type and request time to deliver pages and keep the Service secure. Our backend logs the method, path, status and duration of each request; it does not log the content of your notes or messages.</li>
        </ul>
        <p>We do not use advertising trackers or third-party analytics on the Service.</p>
      </>
    ),
  },
  {
    id: 'how-we-use', title: 'How We Use Your Information', body: (
      <ul>
        <li>To create and secure your account and sign you in.</li>
        <li>To store your workspace and keep it in sync across your browsers and devices.</li>
        <li>To deliver the reminders and notifications you set up.</li>
        <li>To answer your questions with the AI assistant, when you choose to use it.</li>
        <li>To prevent abuse (for example, rate limits on the AI assistant), diagnose faults and keep the Service running.</li>
      </ul>
    ),
  },
  {
    id: 'account-data', title: 'Account and Authentication Data', body: (
      <>
        <p>Accounts are managed by Supabase Auth. When you sign up, your email address and a hashed form of your password are stored by Supabase. We use your email address to sign you in and to send account emails such as address confirmation and password reset.</p>
        <p>After you sign in, a session token is kept in your browser's storage for that tab so you stay signed in. Signing out removes it from that browser.</p>
      </>
    ),
  },
  {
    id: 'workspace-content', title: 'Notes, Tasks, Events and Reminders', body: (
      <>
        <p>Your workspace content is stored in our database (hosted by Supabase) so it is available on every device you sign in to. A copy is also kept in your browser's local storage so the app opens quickly and keeps working briefly offline.</p>
        <p>Database access rules (row-level security) limit each workspace to its members. We do not sell your content or use it for advertising.</p>
        <p>You can export your workspace as Markdown or JSON from Settings at any time.</p>
      </>
    ),
  },
  {
    id: 'ai-assistant', title: 'AI Assistant and Data Processing', body: (
      <>
        <p>The AI assistant is optional. Before it sends anything to a cloud AI model, it asks for your explicit consent, and you can turn the assistant off in Settings.</p>
        <p>When you ask a question, your question and the parts of your workspace relevant to it (for example, matching notes, tasks, events or reminders) are sent to our backend and from there to the AI service provider we use, which generates the answer. <strong>This means workspace content is transmitted to the AI provider when you use the assistant.</strong> The "minimal context" setting limits how much is sent.</p>
        <p>The AI provider currently configured is Google's Gemini API. How Google processes and retains data sent to it is governed by Google's own terms and privacy policy; we make no statement here about its training or retention practices.</p>
        <p>Your assistant conversations (questions, answers and source references) are stored in your workspace so you can see your history.</p>
        <Todo what="Confirm the AI provider and plan used in production, and review its data-use terms (including whether submitted content may be used to improve its models)" />
      </>
    ),
  },
  {
    id: 'third-parties', title: 'Third-Party Service Providers', body: (
      <>
        <p>We rely on these providers to run the Service. They process data on our behalf, only as needed to provide their service:</p>
        <ul>
          <li><strong>Supabase:</strong> database, authentication and real-time synchronisation. Stores your account and workspace data.</li>
          <li><strong>Vercel:</strong> hosts and delivers the website and web application.</li>
          <li><strong>Render:</strong> hosts our backend, which runs the AI assistant and sends push notifications.</li>
          <li><strong>Google (Gemini API):</strong> generates AI assistant answers from the content described in section 6.</li>
          <li><strong>Browser push services</strong> (for example, those run by Google, Mozilla, Apple or Microsoft, depending on your browser): deliver push notifications to your device. Notification content is encrypted before it is handed to them.</li>
        </ul>
        <p>These providers may store and process data outside India.</p>
        <Todo what="Confirm the hosting regions of the Supabase project and Render service" />
      </>
    ),
  },
  {
    id: 'cookies-storage', title: 'Cookies and Local Storage', body: (
      <>
        <p>Manolipi does not use advertising or analytics cookies. It uses your browser's storage for things the Service needs:</p>
        <ul>
          <li><strong>Session storage:</strong> your sign-in session for the current tab.</li>
          <li><strong>Local storage:</strong> a copy of your workspace for fast loading, and your theme choice on the public pages.</li>
          <li><strong>Service worker:</strong> a small script that receives push notifications and opens the app when you click one.</li>
        </ul>
        <p>You can clear this storage in your browser settings; you will then need to sign in again.</p>
      </>
    ),
  },
  {
    id: 'notifications', title: 'Browser Notification Permissions', body: (
      <>
        <p>Manolipi asks for notification permission only when you choose to turn notifications on. If you allow it, your browser creates a push subscription: an address at your browser's push service plus encryption keys. We store it with your account, together with your browser's user-agent string, so we can send notifications to that browser.</p>
        <p>We use it only for the notifications you have set up (such as reminders, task due dates and event start times) and for test notifications you request. Turning notifications off, or signing out on that device, removes the subscription from our database. Subscriptions that the push service reports as expired are deleted automatically.</p>
        <p>A record of each notification (its title, short text, link and delivery status) is kept in your notification history.</p>
      </>
    ),
  },
  {
    id: 'realtime', title: 'Real-Time Data Synchronization', body: (
      <>
        <p>While you are signed in and the app is open, it keeps a secure WebSocket connection (WSS) to Supabase Realtime so changes made on one device appear on your others without a refresh. The connection is opened only after you sign in, is authorised with your session token, and is closed when you sign out. It is not used on the public pages.</p>
        <p>Messages on this connection contain only what changed (the type of record, its identifier, the kind of change and a timestamp), not the content. Your app then fetches the record itself through the same access rules that protect the rest of your data.</p>
      </>
    ),
  },
  {
    id: 'storage-security', title: 'Data Storage and Security', body: (
      <>
        <p>Data is sent over encrypted connections (HTTPS and WSS). Access to workspace data in the database is restricted per user and workspace by row-level security policies, and our backend verifies your session token on every request.</p>
        <p>No method of transmission or storage is completely secure, and we cannot guarantee absolute security. Please use a strong, unique password and sign out on shared devices.</p>
      </>
    ),
  },
  {
    id: 'retention-deletion', title: 'Data Retention and Account Deletion', body: (
      <>
        <p>We keep your account and workspace data for as long as your account exists. Items you delete in the app are removed from your workspace; notes go to Trash first and are removed when you delete them permanently.</p>
        <p>You can delete all of your workspace content yourself at any time from Settings ("Delete all workspace data"). The app does not yet offer a self-service "delete account" button. To delete your account and its data, contact us using the details in section 16. Our providers may keep backups or logs for a limited time under their own policies.</p>
        <Todo what="Account-deletion process, response time, and retention periods for backups, logs and notification history" />
      </>
    ),
  },
  {
    id: 'your-rights', title: 'User Privacy Rights', body: (
      <>
        <p>Subject to applicable law, including India's Digital Personal Data Protection Act, 2023, you may:</p>
        <ul>
          <li>access a summary of your personal data (you can also export your workspace yourself from Settings);</li>
          <li>correct or update your information (most of it you can edit directly in the app);</li>
          <li>ask us to erase your personal data;</li>
          <li>withdraw consent, for example to the AI assistant or notifications, in Settings at any time (this does not affect processing that already took place);</li>
          <li>raise a grievance with us, and if it is not resolved, with the Data Protection Board of India once it is in operation; and</li>
          <li>nominate another person to exercise your rights in the event of your death or incapacity.</li>
        </ul>
        <p>To exercise these rights, contact us using the details in section 16.</p>
      </>
    ),
  },
  {
    id: 'children', title: "Children's Privacy", body: (
      <p>The Service is not directed to children. You must be at least {LEGAL.minimumAge} years old to create an account. We do not knowingly process the personal data of children; if you believe a child has created an account, contact us and we will delete it.</p>
    ),
  },
  {
    id: 'changes', title: 'Changes to This Privacy Policy', body: (
      <p>We may update this Policy when the Service or the law changes. The "Last updated" date at the top shows when it last changed. For significant changes we will give notice in the app or by email before they take effect.</p>
    ),
  },
  { id: 'contact', title: 'Contact Information', body: <><p>For questions about this Policy or your personal data, or to make a request or complaint, contact:</p>{contact}</> },
]

export function PrivacyPolicy() {
  return (
    <LegalLayout
      title="Privacy Policy"
      description="How Manolipi collects, uses, stores and shares your personal information and workspace data."
      effective={LEGAL.effective} updated={LEGAL.updated} sections={sections}
    />
  )
}
