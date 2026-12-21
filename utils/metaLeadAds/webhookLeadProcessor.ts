import { QueryTypes } from 'sequelize';
import sequelize from '../../config/database';
import { getMetaLeadAdsConfig, type MetaLeadAdsConfig } from '../../config/metaLeadAds';
import { logError, logInfo, logWarn } from '../loggerHelper';
import { getLeadById, MetaGraphApiError, type MetaLeadRecord } from './graphClient';
import { mapMetaLead } from './mapLead';
import { isMetaNumericId } from './metaIds';
import { sequelizeMetaLeadAdStore, type MetaLeadAdStore } from './syncLeads';

export type ClaimedLeadgenEvent = {
  id: string;
  leadgenId: string | null;
  pageId: string | null;
  formId: string | null;
  adId: string | null;
  attempts: number;
};

export type LeadgenProcessingOutcome =
  | { status: 'processed'; result: 'inserted' | 'updated' | 'unchanged' }
  | { status: 'retry'; reason: string }
  | { status: 'failed'; reason: string }
  | { status: 'ignored'; reason: string }
  /** Credentials are unusable: release the event without consuming an attempt and pause the worker. */
  | { status: 'auth_paused'; reason: string };

export type MetaLeadWebhookProcessorOptions = {
  getConfig?: () => MetaLeadAdsConfig;
  fetchLead?: (leadId: string, config: MetaLeadAdsConfig) => Promise<MetaLeadRecord>;
  store?: MetaLeadAdStore;
  findFormName?: (metaLeadId: string, formId: string | null) => Promise<string | null>;
  batchSize?: number;
  maxAttempts?: number;
  retryBaseMs?: number;
  retryMaxMs?: number;
  staleAfterMs?: number;
  /** Restricts claiming and stale recovery to these leadgen ids. */
  leadgenIds?: string[];
  /** Checked before each claim; returning true ends the batch after the current event. */
  shouldStop?: () => boolean;
};

export type MetaLeadWebhookBatchSummary = {
  skipped: 'not_configured' | null;
  recovered: number;
  claimed: number;
  processed: number;
  retried: number;
  failed: number;
  ignored: number;
  /** Released back to pending because of an authentication failure (attempt not consumed). */
  released: number;
  /** Outcome could not be recorded because the claim was no longer ours. */
  leaseLost: number;
  /** Sanitized reason when the batch stopped on an authentication failure. */
  authFailure: string | null;
};

/**
 * Retry schedule: delay after attempt n is min(retryMaxMs, retryBaseMs * 2^(n-1)),
 * i.e. 1m, 2m, 4m, 8m, 16m, 32m, 60m; the 8th failed attempt marks the event failed.
 */
export const META_LEAD_WEBHOOK_DEFAULTS = {
  batchSize: 10,
  maxAttempts: 8,
  retryBaseMs: 60_000,
  retryMaxMs: 60 * 60_000,
  staleAfterMs: 10 * 60_000
};

const AUTH_PAUSE_GRAPH_KINDS = new Set<MetaGraphApiError['kind']>(['expired_token', 'not_configured']);

const PERMANENT_GRAPH_KINDS = new Set<MetaGraphApiError['kind']>([
  'permission',
  'missing_lead_task',
  'page_not_accessible',
  'wrong_token_type'
]);

const RETRYABLE_GRAPH_KINDS = new Set<MetaGraphApiError['kind']>(['rate_limit', 'timeout', 'network']);

/** Data/constraint problems that will fail again on retry; anything else from the DB is retried. */
const PERMANENT_DB_ERROR_NAMES = new Set([
  'SequelizeValidationError',
  'SequelizeUniqueConstraintError',
  'SequelizeForeignKeyConstraintError',
  'SequelizeExclusionConstraintError'
]);

export const isAuthPauseError = (error: unknown): error is MetaGraphApiError =>
  error instanceof MetaGraphApiError && AUTH_PAUSE_GRAPH_KINDS.has(error.kind);

const resolveOptions = (options: MetaLeadWebhookProcessorOptions) => ({
  batchSize: Math.max(1, options.batchSize ?? META_LEAD_WEBHOOK_DEFAULTS.batchSize),
  maxAttempts: Math.max(1, options.maxAttempts ?? META_LEAD_WEBHOOK_DEFAULTS.maxAttempts),
  retryBaseMs: Math.max(0, options.retryBaseMs ?? META_LEAD_WEBHOOK_DEFAULTS.retryBaseMs),
  retryMaxMs: Math.max(0, options.retryMaxMs ?? META_LEAD_WEBHOOK_DEFAULTS.retryMaxMs),
  staleAfterMs: Math.max(0, options.staleAfterMs ?? META_LEAD_WEBHOOK_DEFAULTS.staleAfterMs),
  leadgenIds: options.leadgenIds && options.leadgenIds.length ? options.leadgenIds : null
});

const errorCode = (error: unknown): string | null => {
  const err = error as { parent?: { code?: unknown }; original?: { code?: unknown }; code?: unknown };
  const rawCode = err?.parent?.code ?? err?.original?.code ?? err?.code;
  return typeof rawCode === 'string' && /^[A-Za-z0-9_]{1,32}$/.test(rawCode) ? rawCode : null;
};

/** Error summary for last_error and logs: error class and codes only, never messages or payloads. */
export const describeProcessingError = (error: unknown): string => {
  if (error instanceof MetaGraphApiError) {
    const parts = [`graph:${error.kind}`];
    if (error.status != null) parts.push(`status=${error.status}`);
    if (error.code != null) parts.push(`code=${error.code}`);
    if (error.subcode != null) parts.push(`subcode=${error.subcode}`);
    return parts.join(' ');
  }
  const err = error as { name?: unknown };
  const name = typeof err?.name === 'string' && /^[A-Za-z]+$/.test(err.name) ? err.name : 'Error';
  const code = errorCode(error);
  return `error:${name}${code ? ` code=${code}` : ''}`;
};

const classifyFetchError = (error: unknown): LeadgenProcessingOutcome => {
  const reason = describeProcessingError(error);
  if (error instanceof MetaGraphApiError) {
    if (AUTH_PAUSE_GRAPH_KINDS.has(error.kind)) return { status: 'auth_paused', reason };
    if (PERMANENT_GRAPH_KINDS.has(error.kind)) return { status: 'failed', reason };
    if (RETRYABLE_GRAPH_KINDS.has(error.kind) || error.retryable) return { status: 'retry', reason };
    return { status: 'failed', reason };
  }
  return { status: 'retry', reason };
};

const classifyStoreError = (error: unknown): LeadgenProcessingOutcome => {
  const reason = describeProcessingError(error);
  const name = (error as { name?: unknown })?.name;
  const code = errorCode(error);
  const permanent =
    (typeof name === 'string' && PERMANENT_DB_ERROR_NAMES.has(name)) ||
    (code != null && /^2[23][0-9A-Z]{3}$/.test(code));
  return permanent ? { status: 'failed', reason } : { status: 'retry', reason };
};

/** Single-object Graph response whose id is exactly the requested leadgen id. */
const validateLeadResponse = (lead: unknown, leadgenId: string): string | null => {
  if (lead == null || typeof lead !== 'object' || Array.isArray(lead)) return 'invalid_graph_response';
  if (Array.isArray((lead as { data?: unknown }).data)) return 'invalid_graph_response';
  const id = (lead as { id?: unknown }).id;
  if (id == null || String(id).trim() === '') return 'missing_response_id';
  if (typeof id !== 'string' && typeof id !== 'number') return 'invalid_graph_response';
  if (String(id) !== leadgenId) return 'lead_id_mismatch';
  return null;
};

const defaultFetchLead = (leadId: string, config: MetaLeadAdsConfig): Promise<MetaLeadRecord> =>
  getLeadById(leadId, { config });

const defaultFindFormName = async (
  metaLeadId: string,
  formId: string | null
): Promise<string | null> => {
  const rows = (await sequelize.query(
    `SELECT form_name FROM meta_lead_ads
      WHERE form_name IS NOT NULL
        AND (meta_lead_id = :metaLeadId OR (CAST(:formId AS TEXT) IS NOT NULL AND form_id = :formId))
      ORDER BY (meta_lead_id = :metaLeadId) DESC, updated_at DESC
      LIMIT 1`,
    { replacements: { metaLeadId, formId }, type: QueryTypes.SELECT }
  )) as Array<{ form_name: string | null }>;
  return rows[0]?.form_name ?? null;
};

/** Process one claimed event. Never throws; every failure becomes an outcome. */
export const processClaimedLeadgenEvent = async (
  event: ClaimedLeadgenEvent,
  config: MetaLeadAdsConfig,
  options: MetaLeadWebhookProcessorOptions = {}
): Promise<LeadgenProcessingOutcome> => {
  const leadgenId = String(event.leadgenId ?? '').trim();
  if (!leadgenId) return { status: 'ignored', reason: 'missing_leadgen_id' };
  if (!isMetaNumericId(leadgenId)) return { status: 'failed', reason: 'invalid_leadgen_id' };
  const formId = event.formId == null ? null : String(event.formId).trim();
  if (formId != null && !isMetaNumericId(formId)) return { status: 'failed', reason: 'invalid_form_id' };
  const pageId = String(event.pageId ?? '').trim();
  if (!pageId) return { status: 'ignored', reason: 'missing_page_id' };
  if (!config.pageId || pageId !== config.pageId) {
    return { status: 'ignored', reason: 'unexpected_page' };
  }

  const fetchLead = options.fetchLead || defaultFetchLead;
  const store = options.store || sequelizeMetaLeadAdStore;
  const findFormName = options.findFormName || defaultFindFormName;

  let lead: MetaLeadRecord;
  try {
    lead = await fetchLead(leadgenId, config);
  } catch (error) {
    return classifyFetchError(error);
  }

  const invalidResponse = validateLeadResponse(lead, leadgenId);
  if (invalidResponse) return { status: 'failed', reason: invalidResponse };

  try {
    const mapped = mapMetaLead(lead, { pageId: config.pageId, formId, formName: null });
    if (!mapped) return { status: 'failed', reason: 'invalid_lead' };
    if (!mapped.adId && event.adId) mapped.adId = event.adId;
    mapped.formName = await findFormName(mapped.metaLeadId, mapped.formId);
    const result = await store.upsert(mapped);
    try {
      const { importMetaLeadIfFormEnabled } = await import('./callingImport');
      await importMetaLeadIfFormEnabled(mapped.metaLeadId);
    } catch (error) {
      logWarn('Meta lead calling assign after webhook failed', {
        reason: error instanceof Error ? error.message : 'assign_failed'
      });
    }
    return { status: 'processed', result };
  } catch (error) {
    return classifyStoreError(error);
  }
};

const leadgenFilter = (leadgenIds: string[] | null): string =>
  leadgenIds ? 'AND leadgen_id IN (:leadgenIds)' : '';

/** Return expired 'processing' claims to the queue, or fail them once attempts are exhausted. */
export const recoverStaleLeadgenEvents = async (
  options: MetaLeadWebhookProcessorOptions = {}
): Promise<number> => {
  const resolved = resolveOptions(options);
  const rows = (await sequelize.query(
    `UPDATE meta_webhook_events
        SET processing_status = CASE WHEN attempts >= :maxAttempts THEN 'failed' ELSE 'pending' END,
            last_error = CASE WHEN attempts >= :maxAttempts
                              THEN 'processing_timeout; attempts exhausted'
                              ELSE 'processing_timeout' END,
            next_attempt_at = NULL,
            processing_started_at = NULL,
            updated_at = NOW()
      WHERE field = 'leadgen'
        AND processing_status = 'processing'
        AND (processing_started_at IS NULL
             OR processing_started_at < NOW() - (:staleAfterMs * INTERVAL '1 millisecond'))
        ${leadgenFilter(resolved.leadgenIds)}
      RETURNING id`,
    {
      replacements: {
        maxAttempts: resolved.maxAttempts,
        staleAfterMs: resolved.staleAfterMs,
        leadgenIds: resolved.leadgenIds
      },
      type: QueryTypes.SELECT
    }
  )) as Array<{ id: string }>;
  return rows.length;
};

/**
 * Atomically claim the oldest due pending leadgen event. Claiming one event at a time keeps
 * processing_started_at fresh for the event actually being processed; SKIP LOCKED keeps
 * concurrent workers apart and MATERIALIZED keeps the row lock inside the CTE.
 */
export const claimNextLeadgenEvent = async (
  options: MetaLeadWebhookProcessorOptions = {}
): Promise<ClaimedLeadgenEvent | null> => {
  const resolved = resolveOptions(options);
  const rows = (await sequelize.query(
    `WITH next_event AS MATERIALIZED (
        SELECT id FROM meta_webhook_events
         WHERE field = 'leadgen'
           AND processing_status = 'pending'
           AND (next_attempt_at IS NULL OR next_attempt_at <= NOW())
           ${leadgenFilter(resolved.leadgenIds)}
         ORDER BY received_at, id
         LIMIT 1
         FOR UPDATE SKIP LOCKED
      )
      UPDATE meta_webhook_events AS e
         SET processing_status = 'processing',
             processing_started_at = NOW(),
             attempts = e.attempts + 1,
             updated_at = NOW()
        FROM next_event
       WHERE e.id = next_event.id
         AND e.processing_status = 'pending'
      RETURNING e.id, e.leadgen_id, e.page_id, e.form_id, e.ad_id, e.attempts`,
    {
      replacements: { leadgenIds: resolved.leadgenIds },
      type: QueryTypes.SELECT
    }
  )) as Array<{
    id: string;
    leadgen_id: string | null;
    page_id: string | null;
    form_id: string | null;
    ad_id: string | null;
    attempts: number;
  }>;
  const row = rows[0];
  if (!row) return null;
  return {
    id: row.id,
    leadgenId: row.leadgen_id,
    pageId: row.page_id,
    formId: row.form_id,
    adId: row.ad_id,
    attempts: Number(row.attempts)
  };
};

export const retryDelayMs = (
  attempts: number,
  options: MetaLeadWebhookProcessorOptions = {}
): number => {
  const resolved = resolveOptions(options);
  const exponent = Math.max(0, attempts - 1);
  return Math.min(resolved.retryMaxMs, resolved.retryBaseMs * 2 ** exponent);
};

export type FinishLeadgenEventResult = {
  outcome: LeadgenProcessingOutcome;
  /** False when no row matched the claim fence (recovered as stale or changed by an operator). */
  recorded: boolean;
};

/**
 * Record the outcome. The attempts value from the claim fences the update, so a claim that
 * was recovered as stale cannot overwrite a newer attempt; zero affected rows means lease lost.
 */
export const finishLeadgenEvent = async (
  event: ClaimedLeadgenEvent,
  outcome: LeadgenProcessingOutcome,
  options: MetaLeadWebhookProcessorOptions = {}
): Promise<FinishLeadgenEventResult> => {
  const resolved = resolveOptions(options);
  let effective = outcome;
  if (outcome.status === 'retry' && event.attempts >= resolved.maxAttempts) {
    effective = { status: 'failed', reason: `${outcome.reason}; attempts exhausted` };
  }

  const status =
    effective.status === 'retry' || effective.status === 'auth_paused' ? 'pending' : effective.status;
  const lastError =
    effective.status === 'processed'
      ? null
      : (effective.status === 'auth_paused' ? `auth_paused; ${effective.reason}` : effective.reason).slice(0, 500);
  const delayMs = effective.status === 'retry' ? retryDelayMs(event.attempts, options) : null;
  const attemptDelta = effective.status === 'auth_paused' ? -1 : 0;

  const rows = (await sequelize.query(
    `UPDATE meta_webhook_events
        SET processing_status = :status,
            last_error = :lastError,
            attempts = attempts + :attemptDelta,
            processed_at = CASE WHEN :status = 'processed' THEN NOW() ELSE processed_at END,
            next_attempt_at = CASE WHEN CAST(:delayMs AS BIGINT) IS NULL THEN NULL
                                   ELSE NOW() + (CAST(:delayMs AS BIGINT) * INTERVAL '1 millisecond') END,
            processing_started_at = NULL,
            updated_at = NOW()
      WHERE id = :id
        AND processing_status = 'processing'
        AND attempts = :attempts
      RETURNING id`,
    {
      replacements: {
        status,
        lastError,
        attemptDelta,
        delayMs,
        id: event.id,
        attempts: event.attempts
      },
      type: QueryTypes.SELECT
    }
  )) as Array<{ id: string }>;
  return { outcome: effective, recorded: rows.length === 1 };
};

const emptySummary = (): MetaLeadWebhookBatchSummary => ({
  skipped: null,
  recovered: 0,
  claimed: 0,
  processed: 0,
  retried: 0,
  failed: 0,
  ignored: 0,
  released: 0,
  leaseLost: 0,
  authFailure: null
});

/**
 * Recover stale claims, then claim and process up to batchSize events one at a time.
 * Stops early on an authentication failure so the remaining events keep their attempts.
 */
export const runMetaLeadWebhookBatch = async (
  options: MetaLeadWebhookProcessorOptions = {}
): Promise<MetaLeadWebhookBatchSummary> => {
  const summary = emptySummary();
  const resolved = resolveOptions(options);

  summary.recovered = await recoverStaleLeadgenEvents(options);
  if (summary.recovered > 0) {
    logWarn('Meta leadgen webhook events recovered from stale processing', {
      recovered: summary.recovered
    });
  }

  const config = (options.getConfig || getMetaLeadAdsConfig)();
  if (!config.configured) {
    summary.skipped = 'not_configured';
    return summary;
  }

  for (let index = 0; index < resolved.batchSize; index += 1) {
    if (options.shouldStop?.()) break;
    const event = await claimNextLeadgenEvent(options);
    if (!event) break;
    summary.claimed += 1;

    let outcome: LeadgenProcessingOutcome;
    try {
      outcome = await processClaimedLeadgenEvent(event, config, options);
    } catch (error) {
      outcome = { status: 'retry', reason: describeProcessingError(error) };
    }

    let finished: FinishLeadgenEventResult;
    try {
      finished = await finishLeadgenEvent(event, outcome, options);
    } catch (error) {
      logError('Meta leadgen webhook event status update failed', new Error(describeProcessingError(error)), {
        eventId: event.id,
        attempts: event.attempts
      });
      continue;
    }

    if (!finished.recorded) {
      summary.leaseLost += 1;
      logWarn('Meta leadgen webhook event lease lost; outcome discarded', {
        eventId: event.id,
        attempts: event.attempts,
        outcome: finished.outcome.status
      });
      continue;
    }

    const recorded = finished.outcome;
    if (recorded.status === 'processed') summary.processed += 1;
    else if (recorded.status === 'retry') summary.retried += 1;
    else if (recorded.status === 'ignored') summary.ignored += 1;
    else if (recorded.status === 'auth_paused') summary.released += 1;
    else summary.failed += 1;

    const context = {
      eventId: event.id,
      leadgenId: event.leadgenId,
      formId: event.formId,
      attempts: recorded.status === 'auth_paused' ? event.attempts - 1 : event.attempts,
      outcome: recorded.status,
      result: recorded.status === 'processed' ? recorded.result : null,
      reason: recorded.status === 'processed' ? null : recorded.reason
    };
    if (recorded.status === 'processed') {
      logInfo('Meta leadgen webhook event processed', context);
    } else {
      logWarn('Meta leadgen webhook event not processed', context);
    }

    if (recorded.status === 'auth_paused') {
      summary.authFailure = recorded.reason;
      break;
    }
  }

  return summary;
};
