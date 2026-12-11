import { QueryTypes } from 'sequelize';
import sequelize from '../../config/database';

/**
 * Operator views over meta_webhook_events. Responses carry ids, statuses, counts and our own
 * sanitized reason strings only, never payloads, contact details or credentials.
 */

export type MetaWebhookEventStatusReport = {
  counts: Record<'pending' | 'processing' | 'processed' | 'failed' | 'ignored', number> & {
    total: number;
  };
  pending: { due: number; scheduled: number; oldestReceivedAt: string | null; oldestAgeSeconds: number | null };
  failedByReason: Array<{ reason: string; count: number }>;
  ignoredByReason: Array<{ reason: string; count: number }>;
  last24h: { received: number; processed: number; failed: number };
  requeueCandidates: Array<{
    id: string;
    leadgenId: string | null;
    status: string;
    reason: string;
    attempts: number;
    receivedAt: string;
    updatedAt: string;
  }>;
};

const STATUSES = ['pending', 'processing', 'processed', 'failed', 'ignored'] as const;
const REQUEUE_CANDIDATE_LIMIT = 50;

/** last_error is written by the processor from error kinds/codes; re-sanitize before exposing it. */
export const sanitizeReason = (value: unknown): string => {
  const text = String(value ?? '').replace(/[^A-Za-z0-9_:;=.\- ]/g, '').trim();
  return (text || 'unknown').slice(0, 120);
};

const toIso = (value: unknown): string | null =>
  value == null ? null : new Date(value as string | Date).toISOString();

export const getMetaWebhookEventStatusReport = async (): Promise<MetaWebhookEventStatusReport> => {
  const statusRows = (await sequelize.query(
    `SELECT processing_status AS status, COUNT(*)::int AS count
       FROM meta_webhook_events
      WHERE field = 'leadgen'
      GROUP BY processing_status`,
    { type: QueryTypes.SELECT }
  )) as Array<{ status: string; count: number }>;

  const counts = { pending: 0, processing: 0, processed: 0, failed: 0, ignored: 0, total: 0 };
  for (const row of statusRows) {
    const count = Number(row.count) || 0;
    counts.total += count;
    if ((STATUSES as readonly string[]).includes(row.status)) {
      counts[row.status as (typeof STATUSES)[number]] = count;
    }
  }

  const [pendingRow] = (await sequelize.query(
    `SELECT MIN(received_at) AS oldest,
            EXTRACT(EPOCH FROM (NOW() - MIN(received_at)))::bigint AS oldest_age_seconds,
            COUNT(*) FILTER (WHERE next_attempt_at IS NULL OR next_attempt_at <= NOW())::int AS due,
            COUNT(*) FILTER (WHERE next_attempt_at > NOW())::int AS scheduled
       FROM meta_webhook_events
      WHERE field = 'leadgen' AND processing_status = 'pending'`,
    { type: QueryTypes.SELECT }
  )) as Array<{ oldest: Date | null; oldest_age_seconds: string | number | null; due: number; scheduled: number }>;

  const reasonsFor = async (status: 'failed' | 'ignored') =>
    (
      (await sequelize.query(
        `SELECT COALESCE(last_error, 'unknown') AS reason, COUNT(*)::int AS count
           FROM meta_webhook_events
          WHERE field = 'leadgen' AND processing_status = :status
          GROUP BY 1
          ORDER BY 2 DESC
          LIMIT 20`,
        { replacements: { status }, type: QueryTypes.SELECT }
      )) as Array<{ reason: string; count: number }>
    ).map((row) => ({ reason: sanitizeReason(row.reason), count: Number(row.count) || 0 }));

  const [recentRow] = (await sequelize.query(
    `SELECT COUNT(*) FILTER (WHERE received_at >= NOW() - INTERVAL '24 hours')::int AS received,
            COUNT(*) FILTER (WHERE processing_status = 'processed'
                               AND processed_at >= NOW() - INTERVAL '24 hours')::int AS processed,
            COUNT(*) FILTER (WHERE processing_status = 'failed'
                               AND updated_at >= NOW() - INTERVAL '24 hours')::int AS failed
       FROM meta_webhook_events
      WHERE field = 'leadgen'`,
    { type: QueryTypes.SELECT }
  )) as Array<{ received: number; processed: number; failed: number }>;

  const candidates = (await sequelize.query(
    `SELECT id, leadgen_id, processing_status, last_error, attempts, received_at, updated_at
       FROM meta_webhook_events
      WHERE field = 'leadgen'
        AND (processing_status = 'failed'
             OR (processing_status = 'ignored' AND last_error = 'unexpected_page'))
      ORDER BY updated_at DESC
      LIMIT :limit`,
    { replacements: { limit: REQUEUE_CANDIDATE_LIMIT }, type: QueryTypes.SELECT }
  )) as Array<{
    id: string;
    leadgen_id: string | null;
    processing_status: string;
    last_error: string | null;
    attempts: number;
    received_at: Date;
    updated_at: Date;
  }>;

  return {
    counts,
    pending: {
      due: Number(pendingRow?.due) || 0,
      scheduled: Number(pendingRow?.scheduled) || 0,
      oldestReceivedAt: toIso(pendingRow?.oldest),
      oldestAgeSeconds:
        pendingRow?.oldest_age_seconds == null ? null : Number(pendingRow.oldest_age_seconds)
    },
    failedByReason: await reasonsFor('failed'),
    ignoredByReason: await reasonsFor('ignored'),
    last24h: {
      received: Number(recentRow?.received) || 0,
      processed: Number(recentRow?.processed) || 0,
      failed: Number(recentRow?.failed) || 0
    },
    requeueCandidates: candidates.map((row) => ({
      id: row.id,
      leadgenId: row.leadgen_id,
      status: row.processing_status,
      reason: sanitizeReason(row.last_error),
      attempts: Number(row.attempts) || 0,
      receivedAt: toIso(row.received_at) as string,
      updatedAt: toIso(row.updated_at) as string
    }))
  };
};

export type MetaWebhookRequeueActor = { id: string | null; role: string | null };

export type MetaWebhookRequeueResult =
  | {
      ok: true;
      requeued: string[];
      skipped: Array<{ id: string; status: string; reason: 'not_requeueable' }>;
    }
  | { ok: false; notFound: string[] };

/** failed, or ignored only because the Page did not match META_PAGE_ID at the time. */
const isRequeueable = (row: { field: string; processing_status: string; last_error: string | null }): boolean =>
  row.field === 'leadgen' &&
  (row.processing_status === 'failed' ||
    (row.processing_status === 'ignored' && row.last_error === 'unexpected_page'));

/**
 * Requeue explicit event ids in one transaction. Every id is locked and checked first; if any id
 * does not exist nothing changes. Ineligible events (processed, pending, other ignored) are skipped.
 */
export const requeueMetaWebhookEvents = async (
  eventIds: string[],
  actor: MetaWebhookRequeueActor
): Promise<MetaWebhookRequeueResult> =>
  sequelize.transaction(async (transaction) => {
    const rows = (await sequelize.query(
      `SELECT id, field, processing_status, last_error
         FROM meta_webhook_events
        WHERE id IN (:eventIds)
        ORDER BY id
        FOR UPDATE`,
      { replacements: { eventIds }, type: QueryTypes.SELECT, transaction }
    )) as Array<{ id: string; field: string; processing_status: string; last_error: string | null }>;

    const byId = new Map(rows.map((row) => [row.id, row]));
    const notFound = eventIds.filter((id) => !byId.has(id));
    if (notFound.length) return { ok: false as const, notFound };

    const eligible = eventIds.filter((id) => isRequeueable(byId.get(id)!));
    const skipped = eventIds
      .filter((id) => !eligible.includes(id))
      .map((id) => ({ id, status: byId.get(id)!.processing_status, reason: 'not_requeueable' as const }));

    let requeued: string[] = [];
    if (eligible.length) {
      const updated = (await sequelize.query(
        `UPDATE meta_webhook_events
            SET processing_status = 'pending',
                attempts = 0,
                last_error = NULL,
                processed_at = NULL,
                processing_started_at = NULL,
                next_attempt_at = NOW(),
                requeue_count = requeue_count + 1,
                last_requeued_at = NOW(),
                last_requeued_by = :actorId,
                updated_at = NOW()
          WHERE id IN (:eligible)
            AND field = 'leadgen'
            AND (processing_status = 'failed'
                 OR (processing_status = 'ignored' AND last_error = 'unexpected_page'))
          RETURNING id`,
        {
          replacements: { eligible, actorId: actor.id ? String(actor.id).slice(0, 128) : null },
          type: QueryTypes.SELECT,
          transaction
        }
      )) as Array<{ id: string }>;
      const updatedIds = new Set(updated.map((row) => row.id));
      requeued = eligible.filter((id) => updatedIds.has(id));
    }

    return { ok: true as const, requeued, skipped };
  });
