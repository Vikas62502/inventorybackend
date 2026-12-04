/**
 * Quotation Ad Source (§84 / §CL) — persist/echo social vs calling/custom/direct.
 */
import CallingLead from '../models/CallingLead';
import CallingLeadUploadBatch from '../models/CallingLeadUploadBatch';
import { resolveCallingActionSource } from './callingQueueSocialFields';

const SOCIAL_SOURCE_TYPES = new Set([
  'google_sheet',
  'social_media',
  'social',
  'meta',
  'facebook',
  'google',
  'sheet',
  'ads'
]);

const SOCIAL_PLATFORMS = new Set(['ig', 'fb', 'meta', 'instagram', 'facebook']);

export type QuotationLeadSource = 'social' | 'calling' | 'custom' | 'direct';

export const normalizeQuotationLeadSource = (raw: unknown): QuotationLeadSource | null => {
  const value = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[-\s]+/g, '_');
  if (!value) return null;
  if (
    SOCIAL_SOURCE_TYPES.has(value) ||
    value.includes('social') ||
    value.includes('sheet') ||
    value.includes('meta') ||
    value === 'ad' ||
    value === 'ads'
  ) {
    return 'social';
  }
  if (value === 'custom' || value === 'walk_in' || value === 'walkin') return 'custom';
  if (value === 'direct' || value === 'manual' || value === 'none') return 'direct';
  if (value === 'calling' || value === 'calling_data' || value === 'csv' || value === 'normal') {
    return 'calling';
  }
  return 'calling';
};

export const leadSourceFromCallingLead = (
  lead: CallingLead | null | undefined,
  batch?: { sourceType?: string | null; fileName?: string | null } | null
): QuotationLeadSource => {
  if (!lead) return 'direct';
  const resolved = resolveCallingActionSource(lead, batch);
  const sourceType = String(resolved.sourceType || '').trim().toLowerCase();
  const platform = String(resolved.platform || lead.platform || '')
    .trim()
    .toLowerCase();
  if (
    SOCIAL_SOURCE_TYPES.has(sourceType) ||
    Boolean(resolved.sheetSourceId || lead.sheetSourceId) ||
    SOCIAL_PLATFORMS.has(platform) ||
    sourceType.includes('social') ||
    sourceType.includes('sheet') ||
    sourceType.includes('meta')
  ) {
    return 'social';
  }
  if (sourceType === 'custom') return 'custom';
  return 'calling';
};

/** Load lead + batch and resolve leadSource for quotation create. */
export const resolveLeadSourceForCallingLeadId = async (
  callingLeadId: string | null | undefined
): Promise<QuotationLeadSource> => {
  const id = String(callingLeadId || '').trim();
  if (!id) return 'direct';
  const lead = await CallingLead.findByPk(id);
  if (!lead) return 'direct';
  const batch = lead.batchId
    ? await CallingLeadUploadBatch.findByPk(lead.batchId, {
        attributes: ['id', 'fileName', 'sourceType']
      })
    : null;
  return leadSourceFromCallingLead(lead, batch);
};

/** API echo — FE isSocialMediaCallingLead checks sourceType === 'social' etc. */
export const quotationLeadSourceApiFields = (
  row: Record<string, unknown> | null | undefined
): Record<string, unknown> => {
  const callingLeadId = (row?.callingLeadId ?? row?.calling_lead_id ?? null) as string | null;
  const raw =
    row?.leadSource ??
    row?.lead_source ??
    row?.sourceType ??
    row?.source_type ??
    null;
  const leadSource = normalizeQuotationLeadSource(raw) || (callingLeadId ? 'calling' : 'direct');
  const sourceType =
    leadSource === 'social'
      ? 'social'
      : leadSource === 'custom'
        ? 'custom'
        : leadSource === 'direct'
          ? 'direct'
          : 'calling';
  return {
    leadSource,
    lead_source: leadSource,
    sourceType,
    source_type: sourceType,
    lead: callingLeadId
      ? {
          id: callingLeadId,
          sourceType,
          source_type: sourceType,
          leadSource,
          lead_source: leadSource
        }
      : null
  };
};

export const isSocialQuotationLeadSource = (raw: unknown): boolean =>
  normalizeQuotationLeadSource(raw) === 'social';
