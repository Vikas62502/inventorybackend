/** Voice / notification copy for dealer calling alerts. */

const SOCIAL_SOURCE_TYPES = new Set(['google_sheet', 'social_media', 'social', 'meta']);
const SOCIAL_PLATFORMS = new Set(['ig', 'fb', 'meta', 'instagram', 'facebook']);

export type CallingAlertKind = 'new_lead' | 'follow_up';

export function callingAlertVoiceText(opts: { followUp?: boolean; social?: boolean }): string {
  if (opts.followUp && opts.social) return 'Follow up social media';
  if (opts.followUp) return 'Follow up';
  if (opts.social) return 'New lead social media';
  return 'New lead received';
}

export function callingAlertTitle(opts: { followUp?: boolean; social?: boolean }): string {
  if (opts.followUp && opts.social) return 'Follow-up social media';
  if (opts.followUp) return 'Follow-up';
  if (opts.social) return 'New lead social media';
  return 'New lead received';
}

export function isSocialCallingAlertLead(row: Record<string, unknown> | null | undefined): boolean {
  if (!row) return false;
  if (row.social === true || row.social === 'true') return true;

  const leadSource = String(row.leadSource || row.lead_source || '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  if (leadSource === 'social_media' || leadSource === 'social') return true;

  const sourceType = String(row.sourceType || row.source_type || '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  if (
    SOCIAL_SOURCE_TYPES.has(sourceType) ||
    sourceType.includes('sheet') ||
    sourceType.includes('social') ||
    sourceType.includes('meta')
  ) {
    return true;
  }

  if (row.sheetSourceId || row.sheet_source_id) return true;

  const platform = String(row.platform || '')
    .trim()
    .toLowerCase();
  if (SOCIAL_PLATFORMS.has(platform)) return true;

  if (String(row.campaignName || row.campaign_name || '').trim()) return true;
  return false;
}

export function callingAlertFields(
  row: Record<string, unknown> | null | undefined,
  opts?: { followUp?: boolean }
): {
  social: boolean;
  leadSource: string | null;
  lead_source: string | null;
  alertKind: CallingAlertKind;
  alert_kind: CallingAlertKind;
  voiceText: string;
  voice_text: string;
  alertTitle: string;
  alert_title: string;
} {
  const followUp = Boolean(opts?.followUp);
  const social = isSocialCallingAlertLead(row);
  const existingSource = String(row?.leadSource || row?.lead_source || '').trim() || null;
  const leadSource = social ? existingSource || 'social_media' : existingSource;
  const voiceText = callingAlertVoiceText({ followUp, social });
  const alertTitle = callingAlertTitle({ followUp, social });
  const alertKind: CallingAlertKind = followUp ? 'follow_up' : 'new_lead';
  return {
    social,
    leadSource,
    lead_source: leadSource,
    alertKind,
    alert_kind: alertKind,
    voiceText,
    voice_text: voiceText,
    alertTitle,
    alert_title: alertTitle
  };
}

export function toCallingAlertNotification(row: Record<string, unknown>, followUp: boolean) {
  const fields = callingAlertFields(row, { followUp });
  return {
    id: String(row.id || row.leadId || ''),
    leadId: String(row.leadId || row.id || ''),
    name: String(row.name || 'Lead'),
    mobile: String(row.mobile || ''),
    nextFollowUpAt: row.nextFollowUpAt || row.next_follow_up_at || null,
    campaignName: row.campaignName || row.campaign_name || null,
    ...fields
  };
}
