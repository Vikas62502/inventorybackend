import type { MetaLeadField, MetaLeadRecord } from './graphClient';

export type MappedMetaLead = {
  metaLeadId: string;
  pageId: string | null;
  formId: string | null;
  formName: string | null;
  fullName: string | null;
  phoneNumber: string | null;
  email: string | null;
  fieldData: MetaLeadField[] | null;
  createdTime: Date | null;
  adId: string | null;
  adName: string | null;
  campaignId: string | null;
  campaignName: string | null;
  adsetId: string | null;
  rawResponse: MetaLeadRecord;
};

const textOrNull = (value: unknown): string | null => {
  if (value == null) return null;
  const s = String(value).trim();
  return s ? s : null;
};

const normalizeFieldName = (value: unknown): string =>
  String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');

const firstFieldValue = (fields: MetaLeadField[], names: string[]): string | null => {
  for (const field of fields) {
    if (!names.includes(normalizeFieldName(field?.name))) continue;
    const values = Array.isArray(field?.values) ? field.values : [];
    const value = textOrNull(values[0]);
    if (value) return value;
  }
  return null;
};

const parseCreatedTime = (value: unknown): Date | null => {
  const raw = textOrNull(value);
  if (!raw) return null;
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? null : date;
};

/**
 * Normalize a Meta lead record. Custom answers stay in fieldData.
 * Missing identity fields become null.
 */
export const mapMetaLead = (
  lead: MetaLeadRecord,
  context: { pageId?: string | null; formId?: string | null; formName?: string | null } = {}
): MappedMetaLead | null => {
  const metaLeadId = textOrNull(lead?.id);
  if (!metaLeadId) return null;

  const fields = Array.isArray(lead.field_data) ? lead.field_data : [];
  const fullName =
    firstFieldValue(fields, ['full_name', 'fullname', 'name']) ||
    [firstFieldValue(fields, ['first_name']), firstFieldValue(fields, ['last_name'])]
      .filter(Boolean)
      .join(' ')
      .trim() ||
    null;

  return {
    metaLeadId,
    pageId: textOrNull(context.pageId),
    formId: textOrNull(lead.form_id) || textOrNull(context.formId),
    formName: textOrNull(context.formName),
    fullName,
    phoneNumber: firstFieldValue(fields, ['phone_number', 'phone', 'mobile', 'mobile_number']),
    email: firstFieldValue(fields, ['email', 'email_address']),
    fieldData: Array.isArray(lead.field_data) ? lead.field_data : null,
    createdTime: parseCreatedTime(lead.created_time),
    adId: textOrNull(lead.ad_id),
    adName: textOrNull(lead.ad_name),
    campaignId: textOrNull(lead.campaign_id),
    campaignName: textOrNull(lead.campaign_name),
    adsetId: textOrNull(lead.adset_id),
    rawResponse: lead
  };
};
