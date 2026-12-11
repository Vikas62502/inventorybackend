import type { Request } from 'express';

const FORM_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

export const parseMetaLeadFormId = (value: unknown): string | null => {
  if (typeof value !== 'string') return null;
  const formId = value.trim();
  if (!FORM_ID_PATTERN.test(formId)) return null;
  return formId;
};

const EVENT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const MAX_REQUEUE_EVENT_IDS = 100;

/** Body `{ eventIds: string[] }`: 1..100 UUIDs, normalized to lowercase and de-duplicated. */
export const parseMetaWebhookRequeueBody = (
  body: unknown
): { eventIds: string[] } | { error: string } => {
  const raw = (body as { eventIds?: unknown } | null)?.eventIds;
  if (!Array.isArray(raw) || raw.length === 0) {
    return { error: 'eventIds must be a non-empty array' };
  }
  if (raw.length > MAX_REQUEUE_EVENT_IDS) {
    return { error: `eventIds may contain at most ${MAX_REQUEUE_EVENT_IDS} ids` };
  }
  const eventIds: string[] = [];
  for (const value of raw) {
    if (typeof value !== 'string' || !EVENT_ID_PATTERN.test(value.trim())) {
      return { error: 'eventIds must contain only event UUIDs' };
    }
    const id = value.trim().toLowerCase();
    if (!eventIds.includes(id)) eventIds.push(id);
  }
  return { eventIds };
};

const readSingleQueryValue = (value: unknown): string | null | undefined => {
  if (value == null || value === '') return undefined;
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  return null;
};

export const parseMetaLeadPagination = (
  query: Request['query']
): { page: number; limit: number } | { error: string } => {
  const pageRaw = readSingleQueryValue(query.page);
  const limitRaw = readSingleQueryValue(query.limit);

  if (pageRaw === null || limitRaw === null) {
    return { error: 'Invalid pagination parameters' };
  }

  const page = pageRaw === undefined ? 1 : Number(pageRaw);
  const limit = limitRaw === undefined ? 50 : Number(limitRaw);

  if (!Number.isInteger(page) || page < 1 || page > 100000) {
    return { error: 'page must be a positive integer' };
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    return { error: 'limit must be an integer between 1 and 100' };
  }

  return { page, limit };
};
