/**
 * Admin Demap (§120) — latest calling outcome decides whether a lead may be demapped.
 * Eligible: not connected, or connected and not interested.
 * Blocked: follow-up, interested, or a lead that already has a quotation.
 */

export type DemapEligibility = 'not_connected' | 'not_interested' | 'follow_up' | 'interested';

export type DemapActionInput = {
  action?: string | null;
  statusLabel?: string | null;
  statusText?: string | null;
  statusReason?: string | null;
  statusCategory?: string | null;
  reasonCategory?: string | null;
  callRemark?: string | null;
};

const normalize = (value: unknown): string =>
  String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[_/()₹>,-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const NOT_CONNECTED_LABELS = new Set([
  'call unanswered',
  'switched off',
  'not reachable',
  'busy',
  'line busy',
  'busy line busy',
  'call disconnected',
  'wrong number',
  'invalid number',
  'number does not exist',
  'duplicate lead',
  'invalid lead',
  'out of service area',
  'incoming not available'
]);

const FOLLOW_UP_LABELS = new Set([
  'callback later',
  'call back later',
  'follow-up required',
  'follow up required',
  'callback scheduled',
  'follow-up pending',
  'follow up pending',
  'not picking on follow-up',
  'not picking on follow up',
  'rescheduled'
]);

const NOT_INTERESTED_LABELS = new Set([
  'not interested',
  'not interested currently',
  'already installed solar',
  'already in discussion with another vendor',
  'not eligible for solar',
  'tenant no ownership',
  'commercial residential mismatch',
  'no roof space issue',
  'low electricity bill',
  'single phase only',
  'lost lead',
  'already install solar',
  'price too high',
  'budget issue',
  'trust issue',
  'location not serviceable',
  'chose competitor',
  'no requirement',
  'flat issue',
  'apartment issue',
  'low space issue'
]);

const INTERESTED_LABELS = new Set([
  'interested',
  'highly interested',
  'need more information',
  'own house',
  'suitable roof available',
  'high electricity bill 2000',
  '3 phase connection available',
  'site visit scheduled',
  'site visit done',
  'quotation shared',
  'negotiation ongoing',
  'ready to buy',
  'converted deal closed',
  'payment received',
  'installation pending',
  'installation completed',
  'valid lead'
]);

const statusText = (row: DemapActionInput | null | undefined): string => {
  if (!row) return '';
  const direct = row.statusText ?? row.statusLabel ?? row.statusReason;
  if (direct && String(direct).trim()) return String(direct).trim();
  const remark = String(row.callRemark || '').trim();
  const match = remark.match(/^\[([^\]]+)\]\s*([^|]*?)\s*(?:\|\s*(.*))?$/);
  return match ? String(match[2] || '').trim() : '';
};

const isLostReason = (row: DemapActionInput, label: string): boolean => {
  const category = normalize(row.statusCategory).replace(/\s+/g, '_');
  const reason = normalize(row.statusReason);
  return (
    category === 'part_4_rejection_lost' ||
    category === 'part 4 rejection lost' ||
    label.includes('lost') ||
    reason.includes('lost')
  );
};

export const classifyDemapEligibility = (
  row: DemapActionInput | null | undefined,
  hasQuotation = false
): DemapEligibility => {
  if (hasQuotation) return 'interested';

  const action = normalize(row?.action).replace(/\s+/g, '_');
  const label = normalize(statusText(row));
  const reasonCategory = normalize(row?.reasonCategory).replace(/\s+/g, '_');
  const statusCategory = normalize(row?.statusCategory).replace(/[\s-]+/g, '_');

  // Spec lists these as not connected, even when the reports bucket calls some of them invalid.
  if (action === 'start' || NOT_CONNECTED_LABELS.has(label) || (statusCategory === 'call_connectivity' && label)) {
    return 'not_connected';
  }

  if (action === 'follow_up' || action === 'rescheduled' || FOLLOW_UP_LABELS.has(label)) {
    return 'follow_up';
  }

  if (
    action === 'not_interested' ||
    reasonCategory === 'not_interested' ||
    NOT_INTERESTED_LABELS.has(label) ||
    (row ? isLostReason(row, label) : false)
  ) {
    return 'not_interested';
  }
  if (reasonCategory === 'interested' || INTERESTED_LABELS.has(label)) return 'interested';

  if (!row || (!action && !label)) return 'not_connected';
  return 'interested';
};

export const isDemapEligible = (eligibility: DemapEligibility): boolean =>
  eligibility === 'not_connected' || eligibility === 'not_interested';
