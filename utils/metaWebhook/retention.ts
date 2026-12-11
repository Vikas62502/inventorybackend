import { QueryTypes } from 'sequelize';
import sequelize from '../../config/database';

/**
 * Manual retention for meta_webhook_events. Never runs automatically.
 * Only 'processed' and 'ignored' rows are eligible; pending, processing and failed rows are kept
 * regardless of age. Dry run unless execute is true. meta_lead_ads is never touched.
 *
 *   node dist/utils/metaWebhook/retention.js --older-than-days=90            (dry run)
 *   node dist/utils/metaWebhook/retention.js --older-than-days=90 --execute  (delete)
 */

export const RETENTION_ELIGIBLE_STATUSES = ['processed', 'ignored'] as const;
export const MIN_RETENTION_DAYS = 30;
export const DEFAULT_RETENTION_DAYS = 90;
const DELETE_CHUNK = 1000;

export type MetaWebhookRetentionOptions = {
  olderThanDays?: number;
  execute?: boolean;
  /** Restrict to these ids (tests only). */
  onlyIds?: string[];
};

export type MetaWebhookRetentionResult = {
  dryRun: boolean;
  olderThanDays: number;
  cutoff: string;
  matched: number;
  deleted: number;
};

const ELIGIBLE_WHERE = `
  processing_status IN ('processed', 'ignored')
  AND COALESCE(processed_at, updated_at, received_at) < :cutoff`;

export const cleanupMetaWebhookEvents = async (
  options: MetaWebhookRetentionOptions = {}
): Promise<MetaWebhookRetentionResult> => {
  const olderThanDays = options.olderThanDays ?? DEFAULT_RETENTION_DAYS;
  if (!Number.isInteger(olderThanDays) || olderThanDays < MIN_RETENTION_DAYS) {
    throw new Error(`olderThanDays must be an integer >= ${MIN_RETENTION_DAYS}`);
  }
  const cutoff = new Date(Date.now() - olderThanDays * 24 * 60 * 60 * 1000);
  const idFilter = options.onlyIds?.length ? 'AND id IN (:onlyIds)' : '';
  const replacements = { cutoff, onlyIds: options.onlyIds ?? null };

  const [countRow] = (await sequelize.query(
    `SELECT COUNT(*)::int AS count FROM meta_webhook_events WHERE ${ELIGIBLE_WHERE} ${idFilter}`,
    { replacements, type: QueryTypes.SELECT }
  )) as Array<{ count: number }>;
  const matched = Number(countRow?.count) || 0;

  let deleted = 0;
  if (options.execute && matched > 0) {
    for (;;) {
      const rows = (await sequelize.query(
        `DELETE FROM meta_webhook_events
          WHERE id IN (
            SELECT id FROM meta_webhook_events
             WHERE ${ELIGIBLE_WHERE} ${idFilter}
             LIMIT ${DELETE_CHUNK}
          )
            AND processing_status IN ('processed', 'ignored')
          RETURNING id`,
        { replacements, type: QueryTypes.SELECT }
      )) as Array<{ id: string }>;
      deleted += rows.length;
      if (rows.length < DELETE_CHUNK) break;
    }
  }

  return {
    dryRun: !options.execute,
    olderThanDays,
    cutoff: cutoff.toISOString(),
    matched,
    deleted
  };
};

export const parseRetentionArgs = (argv: string[]): { olderThanDays: number; execute: boolean } => {
  let olderThanDays = DEFAULT_RETENTION_DAYS;
  let execute = false;
  for (const arg of argv) {
    if (arg === '--execute') execute = true;
    else if (arg.startsWith('--older-than-days=')) olderThanDays = Number(arg.split('=')[1]);
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return { olderThanDays, execute };
};

if (require.main === module) {
  void (async () => {
    try {
      const args = parseRetentionArgs(process.argv.slice(2));
      const result = await cleanupMetaWebhookEvents(args);
      console.log(JSON.stringify(result));
    } catch (error) {
      console.error(error instanceof Error ? error.message : 'Retention failed');
      process.exitCode = 1;
    } finally {
      await sequelize.close();
    }
  })();
}
