import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'crypto';
import { createServer, type Server } from 'node:http';
import { after, before, describe, it } from 'node:test';
import express from 'express';
import jwt from 'jsonwebtoken';
import { QueryTypes } from 'sequelize';
import sequelize from '../../config/database';
import type { MetaLeadAdsConfig } from '../../config/metaLeadAds';
import MetaLeadAd from '../../models/MetaLeadAd';
import { createMetaLeadAdsRouter } from '../../routes/metaLeadAdsRoutes';
import { removeTestAuthUsers, seedTestAuthUsers, type TestAuthUsers } from '../../tests/testDatabase';
import type { MetaWebhookEventsControllerDeps } from '../../controllers/metaWebhookEventsController';
import { createMetaLeadWebhookWorker, getMetaLeadWebhookWorkerStatus } from './webhookLeadWorker';

const RUN = `8${Date.now().toString().slice(-10)}${Math.floor(100 + Math.random() * 900)}`;
const PAGE_ID = `1${RUN}`;
const SECRET_EMAIL = `secret${RUN}@example.com`;
const TOKEN_TEXT = 'EAAadminTestTokenShouldNeverLeak123';
let sequence = 0;
const nextLeadId = (): string => `${RUN}${String(++sequence).padStart(4, '0')}`;

type EventSeed = {
  status: string;
  lastError?: string | null;
  attempts?: number;
  processed?: boolean;
  field?: string;
};

const insertEvent = async (seed: EventSeed): Promise<{ id: string; leadgenId: string }> => {
  const id = randomUUID();
  const leadgenId = nextLeadId();
  const payload = { field: 'leadgen', value: { leadgen_id: leadgenId, page_id: PAGE_ID, email: SECRET_EMAIL } };
  await sequelize.query(
    `INSERT INTO meta_webhook_events
       (id, page_id, field, leadgen_id, form_id, payload, payload_hash, processing_status,
        attempts, last_error, received_at, processed_at, next_attempt_at, updated_at)
     VALUES (:id, :pageId, :field, :leadgenId, NULL, CAST(:payload AS JSONB), :hash, :status,
        :attempts, :lastError, NOW() - INTERVAL '2 hours', CASE WHEN :processed THEN NOW() ELSE NULL END,
        CASE WHEN :status = 'pending' THEN NOW() + INTERVAL '30 minutes' ELSE NULL END, NOW())`,
    {
      replacements: {
        id,
        pageId: PAGE_ID,
        field: seed.field ?? 'leadgen',
        leadgenId,
        payload: JSON.stringify(payload),
        hash: createHash('sha256').update(`${id}${leadgenId}`).digest('hex'),
        status: seed.status,
        attempts: seed.attempts ?? 0,
        lastError: seed.lastError ?? null,
        processed: Boolean(seed.processed)
      }
    }
  );
  return { id, leadgenId };
};

type EventRow = {
  processing_status: string;
  attempts: number;
  last_error: string | null;
  processed_at: Date | null;
  processing_started_at: Date | null;
  next_attempt_at: Date | null;
  requeue_count: number;
  last_requeued_at: Date | null;
  last_requeued_by: string | null;
};

const readEvent = async (id: string): Promise<EventRow> => {
  const rows = (await sequelize.query(
    `SELECT processing_status, attempts, last_error, processed_at, processing_started_at, next_attempt_at,
            requeue_count, last_requeued_at, last_requeued_by
       FROM meta_webhook_events WHERE id = :id`,
    { replacements: { id }, type: QueryTypes.SELECT }
  )) as EventRow[];
  assert.equal(rows.length, 1);
  return rows[0];
};

const listen = (deps?: MetaWebhookEventsControllerDeps): Promise<{ server: Server; baseUrl: string }> =>
  new Promise((resolve) => {
    const app = express();
    app.use(express.json());
    app.use('/api/meta', createMetaLeadAdsRouter({}, deps ?? {}));
    const server = createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      resolve({ server, baseUrl: `http://127.0.0.1:${port}` });
    });
  });

const closeServer = (server: Server): Promise<void> =>
  new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));

const sign = (id: string, role: string): string =>
  jwt.sign({ id, role }, process.env.JWT_SECRET as string, { expiresIn: '1h' });

const call = async (
  baseUrl: string,
  path: string,
  options: { method?: string; token?: string; body?: unknown } = {}
): Promise<{ status: number; body: any; text: string }> => {
  const headers: Record<string, string> = {};
  if (options.token) headers.authorization = `Bearer ${options.token}`;
  if (options.body !== undefined) headers['content-type'] = 'application/json';
  const response = await fetch(`${baseUrl}${path}`, {
    method: options.method || 'GET',
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body)
  });
  const text = await response.text();
  let body: any = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = null;
  }
  return { status: response.status, body, text };
};

const assertNoSensitiveData = (text: string): void => {
  for (const value of [SECRET_EMAIL, TOKEN_TEXT, 'payload', 'access_token', 'field_data']) {
    assert.equal(text.includes(value), false, `response leaked ${value}`);
  }
};

describe('Meta webhook event admin endpoints', () => {
  let users: TestAuthUsers;
  const previousPageToken = process.env.META_PAGE_ACCESS_TOKEN;

  before(async () => {
    process.env.META_PAGE_ACCESS_TOKEN = TOKEN_TEXT;
    users = await seedTestAuthUsers();
  });

  after(async () => {
    try {
      await sequelize.query(`DELETE FROM meta_webhook_events WHERE leadgen_id LIKE :prefix`, {
        replacements: { prefix: `${RUN}%` }
      });
      await MetaLeadAd.destroy({ where: { pageId: PAGE_ID } });
      await removeTestAuthUsers(users);
    } finally {
      if (previousPageToken === undefined) delete process.env.META_PAGE_ACCESS_TOKEN;
      else process.env.META_PAGE_ACCESS_TOKEN = previousPageToken;
      await sequelize.close();
    }
  });

  it('denies unauthenticated callers and non HR/admin roles', async () => {
    const failed = await insertEvent({ status: 'failed', lastError: 'graph:permission code=200' });
    let wakeUps = 0;
    const { server, baseUrl } = await listen({ onRequeued: () => wakeUps++ });
    try {
      for (const [method, path] of [
        ['GET', '/api/meta/webhook-events/status'],
        ['POST', '/api/meta/webhook-events/requeue']
      ]) {
        const body = method === 'POST' ? { eventIds: [failed.id] } : undefined;
        assert.equal((await call(baseUrl, path, { method, body })).status, 401);
        assert.equal((await call(baseUrl, path, { method, body, token: 'garbage' })).status, 401);
        const dealer = await call(baseUrl, path, { method, body, token: sign(users.dealerId, 'dealer') });
        assert.equal(dealer.status, 403);
        assert.equal(dealer.body.error.code, 'AUTH_004');
        assert.equal((await call(baseUrl, path, { method, body, token: sign(users.agentId, 'agent') })).status, 403);
      }
      assert.equal((await readEvent(failed.id)).processing_status, 'failed');
      assert.equal(wakeUps, 0);
    } finally {
      await closeServer(server);
    }
  });

  it('reports accurate queue status to admin and HR without payloads or credentials', async () => {
    const { server, baseUrl } = await listen();
    try {
      const baseline = (await call(baseUrl, '/api/meta/webhook-events/status', { token: sign(users.adminId, 'admin') }))
        .body.data;
      const reason = `graph:network; attempts exhausted r${RUN}`;
      const failed = await insertEvent({ status: 'failed', lastError: reason, attempts: 8 });
      await insertEvent({ status: 'failed', lastError: reason, attempts: 8 });
      const unexpected = await insertEvent({ status: 'ignored', lastError: 'unexpected_page' });
      await insertEvent({ status: 'processed', processed: true, attempts: 1 });
      await insertEvent({ status: 'pending', attempts: 2 });
      await insertEvent({ status: 'failed', lastError: 'not leadgen', field: 'feed' });

      for (const token of [sign(users.adminId, 'admin'), sign(users.hrId, 'hr')]) {
        const response = await call(baseUrl, '/api/meta/webhook-events/status', { token });
        assert.equal(response.status, 200);
        const data = response.body.data;
        assert.equal(data.counts.failed - baseline.counts.failed, 2);
        assert.equal(data.counts.ignored - baseline.counts.ignored, 1);
        assert.equal(data.counts.processed - baseline.counts.processed, 1);
        assert.equal(data.counts.pending - baseline.counts.pending, 1);
        assert.equal(data.counts.total - baseline.counts.total, 5);
        assert.equal(data.pending.scheduled - baseline.pending.scheduled, 1);
        assert.ok(data.pending.oldestAgeSeconds >= 7000);
        assert.deepEqual(
          data.failedByReason.find((row: { reason: string }) => row.reason === reason),
          { reason, count: 2 }
        );
        const candidateIds = data.requeueCandidates.map((row: { id: string }) => row.id);
        assert.ok(candidateIds.includes(failed.id));
        assert.ok(candidateIds.includes(unexpected.id));
        assert.equal(typeof data.worker.enabled, 'boolean');
        assert.equal(data.authPause.paused, false);
        assertNoSensitiveData(response.text);
      }
    } finally {
      await closeServer(server);
    }
  });

  it('exposes the worker auth pause state without credentials', async () => {
    const paused = {
      ...getMetaLeadWebhookWorkerStatus(),
      authPause: {
        paused: true,
        reason: 'graph:expired_token code=190',
        pausedAt: new Date().toISOString(),
        lastCheckedAt: null,
        nextCheckAt: new Date(Date.now() + 300_000).toISOString()
      }
    };
    const { server, baseUrl } = await listen({ getWorkerStatus: () => paused });
    try {
      const response = await call(baseUrl, '/api/meta/webhook-events/status', { token: sign(users.hrId, 'hr') });
      assert.equal(response.status, 200);
      assert.equal(response.body.data.authPause.paused, true);
      assert.equal(response.body.data.authPause.reason, 'graph:expired_token code=190');
      assertNoSensitiveData(response.text);
    } finally {
      await closeServer(server);
    }
  });

  it('requeues failed and unexpected_page events, records who and when, and wakes the worker', async () => {
    const failed = await insertEvent({ status: 'failed', lastError: 'graph:permission code=200', attempts: 1 });
    const unexpected = await insertEvent({ status: 'ignored', lastError: 'unexpected_page' });
    await sequelize.query(
      `UPDATE meta_webhook_events SET processed_at = NOW(), processing_started_at = NOW() WHERE id = :id`,
      { replacements: { id: failed.id } }
    );
    let wakeUps = 0;
    const { server, baseUrl } = await listen({ onRequeued: () => wakeUps++ });
    try {
      const response = await call(baseUrl, '/api/meta/webhook-events/requeue', {
        method: 'POST',
        token: sign(users.adminId, 'admin'),
        body: { eventIds: [failed.id.toUpperCase(), unexpected.id, failed.id] }
      });
      assert.equal(response.status, 200);
      assert.deepEqual(response.body.data, { requeued: [failed.id, unexpected.id], skipped: [] });
      assert.equal(wakeUps, 1);
      assertNoSensitiveData(response.text);

      for (const id of [failed.id, unexpected.id]) {
        const row = await readEvent(id);
        assert.equal(row.processing_status, 'pending');
        assert.equal(row.attempts, 0);
        assert.equal(row.last_error, null);
        assert.equal(row.processed_at, null);
        assert.equal(row.processing_started_at, null);
        assert.ok(row.next_attempt_at && new Date(row.next_attempt_at).getTime() <= Date.now() + 1000);
        assert.equal(row.requeue_count, 1);
        assert.equal(row.last_requeued_by, users.adminId);
        assert.ok(row.last_requeued_at);
      }

      await sequelize.query(
        `UPDATE meta_webhook_events SET processing_status = 'failed', last_error = 'x' WHERE id = :id`,
        { replacements: { id: failed.id } }
      );
      const byHr = await call(baseUrl, '/api/meta/webhook-events/requeue', {
        method: 'POST',
        token: sign(users.hrId, 'hr'),
        body: { eventIds: [failed.id] }
      });
      assert.equal(byHr.status, 200);
      const row = await readEvent(failed.id);
      assert.equal(row.requeue_count, 2);
      assert.equal(row.last_requeued_by, users.hrId);
    } finally {
      await closeServer(server);
    }
  });

  it('skips processed, pending, and other ignored events without changing them', async () => {
    const processed = await insertEvent({ status: 'processed', processed: true, attempts: 1 });
    const pending = await insertEvent({ status: 'pending', attempts: 1 });
    const ignored = await insertEvent({ status: 'ignored', lastError: 'missing_page_id' });
    const otherField = await insertEvent({ status: 'failed', lastError: 'x', field: 'feed' });
    let wakeUps = 0;
    const { server, baseUrl } = await listen({ onRequeued: () => wakeUps++ });
    try {
      const response = await call(baseUrl, '/api/meta/webhook-events/requeue', {
        method: 'POST',
        token: sign(users.adminId, 'admin'),
        body: { eventIds: [processed.id, pending.id, ignored.id, otherField.id] }
      });
      assert.equal(response.status, 200);
      assert.deepEqual(response.body.data.requeued, []);
      assert.deepEqual(
        response.body.data.skipped.map((item: { id: string; status: string; reason: string }) => [item.id, item.status, item.reason]),
        [
          [processed.id, 'processed', 'not_requeueable'],
          [pending.id, 'pending', 'not_requeueable'],
          [ignored.id, 'ignored', 'not_requeueable'],
          [otherField.id, 'failed', 'not_requeueable']
        ]
      );
      assert.equal(wakeUps, 0);
      assert.equal((await readEvent(processed.id)).processing_status, 'processed');
      assert.equal((await readEvent(pending.id)).attempts, 1);
      assert.equal((await readEvent(ignored.id)).last_error, 'missing_page_id');
      assert.equal((await readEvent(processed.id)).requeue_count, 0);
    } finally {
      await closeServer(server);
    }
  });

  it('rejects unknown ids atomically and validates the request body', async () => {
    const failed = await insertEvent({ status: 'failed', lastError: 'graph:permission code=200' });
    const unknown = randomUUID();
    const { server, baseUrl } = await listen();
    const token = sign(users.adminId, 'admin');
    try {
      const response = await call(baseUrl, '/api/meta/webhook-events/requeue', {
        method: 'POST',
        token,
        body: { eventIds: [failed.id, unknown] }
      });
      assert.equal(response.status, 404);
      assert.equal(response.body.error.code, 'META_008');
      assert.deepEqual(response.body.data.notFound, [unknown]);
      assert.equal((await readEvent(failed.id)).processing_status, 'failed');

      const invalidBodies = [
        undefined,
        {},
        { eventIds: [] },
        { eventIds: 'abc' },
        { eventIds: ['not-a-uuid'] },
        { eventIds: [123] },
        { eventIds: ["' OR 1=1 --"] },
        { eventIds: Array.from({ length: 101 }, () => randomUUID()) }
      ];
      for (const body of invalidBodies) {
        const invalid = await call(baseUrl, '/api/meta/webhook-events/requeue', { method: 'POST', token, body });
        assert.equal(invalid.status, 400, JSON.stringify(body)?.slice(0, 60));
        assert.equal(invalid.body.error.code, 'VAL_001');
      }
      assert.equal((await readEvent(failed.id)).processing_status, 'failed');
    } finally {
      await closeServer(server);
    }
  });

  it('a requeued event is picked up by the woken worker and processed', async () => {
    const event = await insertEvent({ status: 'ignored', lastError: 'unexpected_page' });
    const config: MetaLeadAdsConfig = {
      pageId: PAGE_ID,
      pageAccessToken: TOKEN_TEXT,
      tokenSource: 'page',
      apiVersion: 'v27.0',
      timeoutMs: 5000,
      configured: true
    };
    const fetched: string[] = [];
    const worker = createMetaLeadWebhookWorker({
      getConfig: () => config,
      leadgenIds: [event.leadgenId],
      triggerDelayMs: 0,
      fetchLead: async (id) => {
        fetched.push(id);
        return { id, field_data: [{ name: 'full_name', values: ['Requeue Test'] }] };
      },
      findFormName: async () => null
    });
    const { server, baseUrl } = await listen({ onRequeued: () => worker.trigger() });
    try {
      const response = await call(baseUrl, '/api/meta/webhook-events/requeue', {
        method: 'POST',
        token: sign(users.adminId, 'admin'),
        body: { eventIds: [event.id] }
      });
      assert.equal(response.status, 200);
      const started = Date.now();
      while ((await readEvent(event.id)).processing_status !== 'processed') {
        assert.ok(Date.now() - started < 5000, 'worker did not process the requeued event');
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      assert.deepEqual(fetched, [event.leadgenId]);
      assert.equal(await MetaLeadAd.count({ where: { metaLeadId: event.leadgenId } }), 1);
    } finally {
      await worker.stop();
      await closeServer(server);
    }
  });
});
