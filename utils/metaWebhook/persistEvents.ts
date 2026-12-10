import { randomUUID } from 'crypto';
import sequelize from '../../config/database';
import MetaWebhookEvent from '../../models/MetaWebhookEvent';
import type { ExtractedMetaWebhookEvent } from './parsePayload';

export type PersistMetaWebhookResult = {
  inserted: number;
  duplicates: number;
};

export type PersistMetaWebhookEvents = (
  events: ExtractedMetaWebhookEvent[]
) => Promise<PersistMetaWebhookResult>;

const isUniqueConstraintError = (error: unknown): boolean => {
  const err = error as { name?: string; parent?: { code?: string }; original?: { code?: string } };
  return (
    err?.name === 'SequelizeUniqueConstraintError' ||
    err?.parent?.code === '23505' ||
    err?.original?.code === '23505'
  );
};

/**
 * Persist webhook events before acknowledgement.
 * Duplicate leadgen_id / payload_hash rows are treated as already stored.
 * Throws on any non-duplicate database failure so the caller can refuse 200.
 */
export const persistMetaWebhookEvents: PersistMetaWebhookEvents = async (events) => {
  let inserted = 0;
  let duplicates = 0;

  await sequelize.transaction(async (transaction) => {
    for (const event of events) {
      try {
        await sequelize.transaction({ transaction }, async (savepoint) => {
          await MetaWebhookEvent.create(
            {
              id: randomUUID(),
              pageId: event.pageId,
              field: event.field,
              leadgenId: event.leadgenId,
              formId: event.formId,
              adId: event.adId,
              payload: (event.payload ?? {}) as object,
              payloadHash: event.payloadHash,
              processingStatus: event.processingStatus,
              attempts: 0,
              receivedAt: new Date()
            },
            { transaction: savepoint }
          );
        });
        inserted += 1;
      } catch (error) {
        if (isUniqueConstraintError(error)) {
          duplicates += 1;
          continue;
        }
        throw error;
      }
    }
  });

  return { inserted, duplicates };
};
