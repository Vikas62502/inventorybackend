import { createHash } from 'crypto';

export type MetaWebhookProcessingStatus = 'pending' | 'ignored';

export type ExtractedMetaWebhookEvent = {
  pageId: string | null;
  field: string;
  leadgenId: string | null;
  formId: string | null;
  adId: string | null;
  payload: unknown;
  payloadHash: string;
  processingStatus: MetaWebhookProcessingStatus;
};

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

const asNullableString = (value: unknown): string | null => {
  if (value == null) return null;
  const s = String(value).trim();
  return s ? s : null;
};

const hashPayload = (value: unknown): string =>
  createHash('sha256').update(JSON.stringify(value ?? null), 'utf8').digest('hex');

const buildEvent = (input: {
  pageId: string | null;
  field: string;
  leadgenId: string | null;
  formId: string | null;
  adId: string | null;
  payload: unknown;
  processingStatus: MetaWebhookProcessingStatus;
}): ExtractedMetaWebhookEvent => ({
  ...input,
  payloadHash: hashPayload({
    pageId: input.pageId,
    field: input.field,
    leadgenId: input.leadgenId,
    formId: input.formId,
    adId: input.adId,
    payload: input.payload
  })
});

/**
 * Extract leadgen (and other) change events from a Meta webhook payload.
 * Never throws — unexpected shapes become a single ignored row.
 */
export const extractMetaWebhookEvents = (payload: unknown): ExtractedMetaWebhookEvent[] => {
  const body = asRecord(payload);
  if (!body) {
    return [
      buildEvent({
        pageId: null,
        field: 'unknown',
        leadgenId: null,
        formId: null,
        adId: null,
        payload,
        processingStatus: 'ignored'
      })
    ];
  }

  const entries = Array.isArray(body.entry) ? body.entry : [];
  const events: ExtractedMetaWebhookEvent[] = [];

  for (const entry of entries) {
    const entryRecord = asRecord(entry);
    if (!entryRecord) continue;

    const entryPageId = asNullableString(entryRecord.id);
    const changes = Array.isArray(entryRecord.changes) ? entryRecord.changes : [];

    if (!changes.length) {
      events.push(
        buildEvent({
          pageId: entryPageId,
          field: 'unknown',
          leadgenId: null,
          formId: null,
          adId: null,
          payload: { object: body.object ?? null, entry: entryRecord },
          processingStatus: 'ignored'
        })
      );
      continue;
    }

    for (const change of changes) {
      const changeRecord = asRecord(change);
      if (!changeRecord) continue;
      const value = asRecord(changeRecord.value) || {};
      const field = asNullableString(changeRecord.field) || 'unknown';
      const leadgenId = asNullableString(value.leadgen_id);
      const pageId = asNullableString(value.page_id) || entryPageId;
      const formId = asNullableString(value.form_id);
      const adId = asNullableString(value.ad_id);
      const isLeadgen = field === 'leadgen' && Boolean(leadgenId);

      events.push(
        buildEvent({
          pageId,
          field,
          leadgenId,
          formId,
          adId,
          payload: {
            object: body.object ?? null,
            entry_id: entryRecord.id ?? null,
            entry_time: entryRecord.time ?? null,
            change: changeRecord
          },
          processingStatus: isLeadgen ? 'pending' : 'ignored'
        })
      );
    }
  }

  if (!events.length) {
    events.push(
      buildEvent({
        pageId: null,
        field: 'unknown',
        leadgenId: null,
        formId: null,
        adId: null,
        payload: body,
        processingStatus: 'ignored'
      })
    );
  }

  return events;
};
