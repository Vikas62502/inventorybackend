/**
 * Dealer custom calling lead — dropdown lead_source (§DJ / FE §105).
 * Distinct from batch source_type (always `custom`) and from Calling Reports
 * social_media / calling_data classification.
 */

export const CUSTOM_CALLING_LEAD_SOURCES = [
  'normal',
  'social_media',
  'reference',
  'deepcall',
  'whatsapp_ads'
] as const;

export type CustomCallingLeadSource = (typeof CUSTOM_CALLING_LEAD_SOURCES)[number];

const ALLOWED = new Set<string>(CUSTOM_CALLING_LEAD_SOURCES);

/** Normalize FE / aliases → canonical slug, or null if missing/unknown. */
export function parseCustomCallingLeadSource(raw: unknown): CustomCallingLeadSource | null {
  if (raw === undefined || raw === null || raw === '') return null;
  let s = String(raw)
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  if (s === 'whatsapp' || s === 'whatsappads' || s === 'whats_app_ads') {
    s = 'whatsapp_ads';
  }
  if (s === 'social' || s === 'socialmedia') {
    s = 'social_media';
  }
  if (s === 'deep_call') s = 'deepcall';
  if (s === 'personal_reference') s = 'reference';
  if (s === 'normal_lead' || s === 'calling_data' || s === 'calling') s = 'normal';
  return ALLOWED.has(s) ? (s as CustomCallingLeadSource) : null;
}

export function pickCustomCallingLeadSourceRaw(
  body: Record<string, unknown> | null | undefined
): unknown {
  if (!body || typeof body !== 'object') return undefined;
  return body.leadSource ?? body.lead_source;
}

export function serializeCustomCallingLeadSourceFields(
  lead: { leadSource?: string | null; lead_source?: string | null } | null | undefined
): { leadSource: string; lead_source: string } | Record<string, never> {
  const n = parseCustomCallingLeadSource(lead?.leadSource ?? lead?.lead_source);
  if (!n) return {};
  return { leadSource: n, lead_source: n };
}
