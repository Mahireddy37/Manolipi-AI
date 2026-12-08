// Facts the legal pages depend on, in one place. Items marked OWNER must be confirmed or supplied by the owner of Manolipi
// (and reviewed by a lawyer familiar with Indian law, including the Digital Personal Data Protection Act, 2023) before the
// pages are relied on. Until then they render as clearly marked notices instead of invented details.

export const LEGAL = {
  /** Date these texts were first published. */
  effective: '8 December 2026',
  /** Change this whenever either text changes. */
  updated: '8 December 2026',
  /** OWNER: legal name of the person or entity that operates Manolipi. */
  operator: null as string | null,
  /** OWNER: contact email for privacy questions and requests. */
  contactEmail: null as string | null,
  /** OWNER: name and contact of the Grievance Officer (IT Rules 2011 / DPDP Act). */
  grievanceOfficer: null as string | null,
  /** OWNER: city whose courts have jurisdiction. */
  jurisdictionCity: null as string | null,
  /** OWNER: minimum age to use the service. */
  minimumAge: 18,
}

export const OWNER_TODO = 'To be provided by the operator before publication.'
