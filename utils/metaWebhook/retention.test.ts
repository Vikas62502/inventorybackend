import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { QueryTypes } from 'sequelize';
import sequelize from '../../config/database';
import { prepareTestDatabase } from '../../tests/testDatabase';
import { cleanupMetaWebhookEvents, MIN_RETENTION_DAYS, parseRetentionArgs } from './retention';

const RUN = `6${Date.now().toString().slice(-10)}`;
let sequence = 0;

const insertEvent = async (status: string, ageDays: number): Promise<string> => {
  const id = randomUUID();
  const leadgenId = `${RUN}${String(++sequence).padStart(4, '0')}`;
  await sequelize.query(
    `INSERT INTO meta_webhook_events
       (id, page_id, field, leadgen_id, payload, payload_hash, processing_status, attempts,
        received_at, processed_at, updated_at)
     VALUES (:id, 'p', 'leadgen', :leadgenId, CAST('{}' AS JSONB), :hash, :status, 1,
        NOW() - (:ageDays * INTERVAL '1 day'),
        CASE WHEN :status = 'processed' THEN NOW() - (:ageDays * INTERVAL '1 day') ELSE NULL END,
        NOW() - (:ageDays * INTERVAL '1 day'))`,
    {
      replacements: {
        id,
        leadgenId,
        status,
        ageDays,
        hash: createHash('sha256').update(id).digest('hex')
      }
    }
  );
  return id;
};

const existing = async (ids: string[]): Promise<string[]> =>
  (
    (await sequelize.query(`SELECT id FROM meta_webhook_events WHERE id IN (:ids)`, {
      replacements: { ids },
      type: QueryTypes.SELECT
    })) as Array<{ id: string }>
  ).map((row) => row.id);

describe('Meta webhook event retention', () => {
  const ids: Record<string, string> = {};

  before(async () => {
    await prepareTestDatabase();
    for (const status of ['processed', 'ignored', 'pending', 'processing', 'failed']) {
      ids[`old-${status}`] = await insertEvent(status, 200);
    }
    ids['recent-processed'] = await insertEvent('processed', 5);
    ids['recent-ignored'] = await insertEvent('ignored', 5);
  });

  after(async () => {
    try {
      await sequelize.query(`DELETE FROM meta_webhook_events WHERE leadgen_id LIKE :prefix`, {
        replacements: { prefix: `${RUN}%` }
      });
    } finally {
      await sequelize.close();
    }
  });

  it('is a dry run by default and deletes nothing', async () => {
    const all = Object.values(ids);
    const result = await cleanupMetaWebhookEvents({ olderThanDays: 90, onlyIds: all });
    assert.equal(result.dryRun, true);
    assert.equal(result.matched, 2);
    assert.equal(result.deleted, 0);
    assert.equal((await existing(all)).length, all.length);
    assert.deepEqual(parseRetentionArgs([]), { olderThanDays: 90, execute: false });
    assert.deepEqual(parseRetentionArgs(['--older-than-days=120', '--execute']), { olderThanDays: 120, execute: true });
    assert.throws(() => parseRetentionArgs(['--force']));
  });

  it('deletes only old processed and ignored events; pending, processing and failed are kept', async () => {
    const all = Object.values(ids);
    const result = await cleanupMetaWebhookEvents({ olderThanDays: 90, execute: true, onlyIds: all });
    assert.equal(result.dryRun, false);
    assert.equal(result.deleted, 2);
    const remaining = new Set(await existing(all));
    assert.equal(remaining.has(ids['old-processed']), false);
    assert.equal(remaining.has(ids['old-ignored']), false);
    for (const key of ['old-pending', 'old-processing', 'old-failed', 'recent-processed', 'recent-ignored']) {
      assert.equal(remaining.has(ids[key]), true, `${key} must be kept`);
    }
  });

  it('refuses short retention windows and never runs at startup', async () => {
    await assert.rejects(() => cleanupMetaWebhookEvents({ olderThanDays: MIN_RETENTION_DAYS - 1, execute: true }));
    await assert.rejects(() => cleanupMetaWebhookEvents({ olderThanDays: 1.5 }));
    const root = path.resolve(__dirname, '..', '..');
    for (const file of ['server.ts', 'config/sequelizeBootstrap.ts']) {
      assert.equal(readFileSync(path.join(root, file), 'utf8').includes('retention'), false, file);
    }
  });
});
