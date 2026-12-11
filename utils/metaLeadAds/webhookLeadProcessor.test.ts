import assert from 'node:assert/strict';
import { randomUUID } from 'crypto';
import { createServer, type Server } from 'node:http';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import express from 'express';
import { Op, QueryTypes } from 'sequelize';
import sequelize from '../../config/database';
import logger from '../../config/logger';
import type { MetaLeadAdsConfig } from '../../config/metaLeadAds';
import CallingLead from '../../models/CallingLead';
import MetaLeadAd from '../../models/MetaLeadAd';
import { createMetaWebhookRouter } from '../../routes/metaWebhookRoutes';
import { prepareTestDatabase } from '../../tests/testDatabase';
import { signMetaWebhookBody } from '../metaWebhook/cryptoSafe';
import { extractMetaWebhookEvents } from '../metaWebhook/parsePayload';
import { persistMetaWebhookEvents } from '../metaWebhook/persistEvents';
import { MetaGraphApiError, type MetaLeadRecord } from './graphClient';
import {
  claimNextLeadgenEvent,
  finishLeadgenEvent,
  META_LEAD_WEBHOOK_DEFAULTS,
  recoverStaleLeadgenEvents,
  retryDelayMs,
  runMetaLeadWebhookBatch,
  type MetaLeadWebhookProcessorOptions
} from './webhookLeadProcessor';
import { createMetaLeadWebhookWorker } from './webhookLeadWorker';

const APP_SECRET = 'step6-test-app-secret';
const RUN = `7${Date.now().toString().slice(-10)}${Math.floor(100 + Math.random() * 900)}`;
const PAGE_ID = `1${RUN}`;
const OTHER_PAGE_ID = `2${RUN}`;
const FORM_ID = `3${RUN}`;
const PAGE_TOKEN = 'EAAstep6PageTokenShouldNeverLeak123456';
const SYSTEM_TOKEN = 'EAAstep6SystemTokenShouldNeverLeak123456';
const MINUTE = 60_000;

const testConfig = (): MetaLeadAdsConfig => ({
  pageId: PAGE_ID,
  pageAccessToken: PAGE_TOKEN,
  systemUserAccessToken: SYSTEM_TOKEN,
  tokenSource: 'system_user',
  apiVersion: 'v27.0',
  timeoutMs: 5000,
  configured: true
});

let sequence = 0;
const nextLeadId = (): string => `${RUN}${String(++sequence).padStart(4, '0')}`;

const personFor = (leadId: string) => {
  const digits = String(Math.floor(10_000_000 + Math.random() * 89_999_999));
  return {
    name: `Step Six ${leadId.slice(-6)}`,
    phone: `+9198${digits}`,
    phoneDigits: `9198${digits}`,
    email: `lead${leadId}@example.com`
  };
};

const leadRecord = (leadId: string, person = personFor(leadId)): MetaLeadRecord => ({
  id: leadId,
  created_time: '2026-12-11T10:00:00+0000',
  form_id: FORM_ID,
  ad_id: 'ad-step6',
  campaign_id: 'campaign-step6',
  campaign_name: 'Step 6 Campaign',
  field_data: [
    { name: 'full_name', values: [person.name] },
    { name: 'phone_number', values: [person.phone] },
    { name: 'email', values: [person.email] },
    { name: 'roof_type', values: ['RCC'] }
  ]
});

const webhookBody = (leadId: string, pageId = PAGE_ID, formId = FORM_ID): string =>
  JSON.stringify({
    object: 'page',
    entry: [
      {
        id: pageId,
        time: 1765440000,
        changes: [
          {
            field: 'leadgen',
            value: { leadgen_id: leadId, page_id: pageId, form_id: formId, ad_id: 'ad-step6', created_time: 1765440000 }
          }
        ]
      }
    ]
  });

const storeEvent = async (leadId: string, pageId = PAGE_ID, formId = FORM_ID): Promise<void> => {
  await persistMetaWebhookEvents(extractMetaWebhookEvents(JSON.parse(webhookBody(leadId, pageId, formId))));
};

type EventRow = {
  id: string;
  processing_status: string;
  attempts: number;
  last_error: string | null;
  next_attempt_at: Date | null;
  processing_started_at: Date | null;
  processed_at: Date | null;
};

const readEvents = async (leadId: string): Promise<EventRow[]> =>
  (await sequelize.query(
    `SELECT id, processing_status, attempts, last_error, next_attempt_at, processing_started_at, processed_at
       FROM meta_webhook_events WHERE leadgen_id = :leadId`,
    { replacements: { leadId }, type: QueryTypes.SELECT }
  )) as EventRow[];

const readEvent = async (leadId: string): Promise<EventRow> => {
  const rows = await readEvents(leadId);
  assert.equal(rows.length, 1, `expected one event row for ${leadId}`);
  return rows[0];
};

const makeDue = (leadId: string) =>
  sequelize.query(
    `UPDATE meta_webhook_events SET next_attempt_at = NOW() - INTERVAL '1 second' WHERE leadgen_id = :leadId`,
    { replacements: { leadId } }
  );

const waitFor = async (check: () => Promise<boolean>, timeoutMs = 8000): Promise<void> => {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('condition not met in time');
};

const processorOptions = (
  leadIds: string[],
  overrides: Partial<MetaLeadWebhookProcessorOptions> = {}
): MetaLeadWebhookProcessorOptions => ({
  getConfig: testConfig,
  leadgenIds: leadIds,
  retryBaseMs: 60_000,
  ...overrides
});

const listen = (
  onPersisted: () => void
): Promise<{ server: Server; baseUrl: string }> =>
  new Promise((resolve) => {
    const app = express();
    app.use(
      '/api/webhooks/meta',
      express.raw({ type: () => true, limit: '2mb' }),
      createMetaWebhookRouter(persistMetaWebhookEvents, onPersisted)
    );
    const server = createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      resolve({ server, baseUrl: `http://127.0.0.1:${port}` });
    });
  });

const closeServer = (server: Server): Promise<void> =>
  new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });

const postWebhook = (baseUrl: string, body: string, secret = APP_SECRET) =>
  fetch(`${baseUrl}/api/webhooks/meta`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Hub-Signature-256': signMetaWebhookBody(body, secret)
    },
    body
  });

const captureLogs = (): { lines: string[]; restore: () => void } => {
  const lines: string[] = [];
  const target = logger as unknown as Record<'info' | 'warn' | 'error', (...args: unknown[]) => unknown>;
  const originals = { info: target.info, warn: target.warn, error: target.error };
  for (const level of ['info', 'warn', 'error'] as const) {
    target[level] = (message: unknown, meta?: unknown) => {
      lines.push(`${level} ${String(message)} ${JSON.stringify(meta ?? {})}`);
      return logger;
    };
  }
  return {
    lines,
    restore: () => {
      target.info = originals.info;
      target.warn = originals.warn;
      target.error = originals.error;
    }
  };
};

const graphError = (kind: MetaGraphApiError['kind'], extra: Partial<{ status: number; code: number }> = {}) =>
  new MetaGraphApiError({ message: `Meta ${kind} with access_token=${PAGE_TOKEN}`, kind, ...extra });

describe('Meta leadgen webhook processing', () => {
  const previousSecret = process.env.META_APP_SECRET;

  before(async () => {
    process.env.META_APP_SECRET = APP_SECRET;
    await prepareTestDatabase();
  });

  after(async () => {
    if (previousSecret === undefined) delete process.env.META_APP_SECRET;
    else process.env.META_APP_SECRET = previousSecret;
    try {
      await sequelize.query(`DELETE FROM meta_webhook_events WHERE leadgen_id LIKE :prefix`, {
        replacements: { prefix: `${RUN}%` }
      });
      await MetaLeadAd.destroy({ where: { metaLeadId: { [Op.like]: `${RUN}%` } } });
    } finally {
      await sequelize.close();
    }
  });

  it('persists a valid event before HTTP 200 and does not wait for the Graph API', async () => {
    const leadId = nextLeadId();
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const fetched: string[] = [];
    const worker = createMetaLeadWebhookWorker({
      ...processorOptions([leadId]),
      triggerDelayMs: 0,
      fetchLead: async (id) => {
        fetched.push(id);
        await gate;
        return leadRecord(id);
      }
    });
    let statusWhenNotified: string | null = null;
    const { server, baseUrl } = await listen(() => {
      void readEvent(leadId).then((row) => {
        statusWhenNotified = row.processing_status;
        worker.trigger();
      });
    });

    try {
      const response = await postWebhook(baseUrl, webhookBody(leadId));
      assert.equal(response.status, 200);
      const atResponse = await readEvent(leadId);
      assert.ok(['pending', 'processing'].includes(atResponse.processing_status));

      await waitFor(async () => fetched.length === 1);
      assert.equal(statusWhenNotified, 'pending');
      assert.equal((await readEvent(leadId)).processing_status, 'processing');

      release();
      await waitFor(async () => (await readEvent(leadId)).processing_status === 'processed');
      const row = await readEvent(leadId);
      assert.equal(row.attempts, 1);
      assert.equal(row.last_error, null);
      assert.ok(row.processed_at);
      assert.deepEqual(fetched, [leadId]);
    } finally {
      release();
      await worker.stop();
      await closeServer(server);
    }
  });

  it('rejects an invalid signature without persisting or processing', async () => {
    const leadId = nextLeadId();
    let notified = 0;
    const { server, baseUrl } = await listen(() => {
      notified += 1;
    });
    try {
      const response = await postWebhook(baseUrl, webhookBody(leadId), 'wrong-secret');
      assert.equal(response.status, 401);
      assert.equal((await readEvents(leadId)).length, 0);
      assert.equal(notified, 0);
    } finally {
      await closeServer(server);
    }
  });

  it('fetches the lead, maps fields, and upserts into meta_lead_ads', async () => {
    const leadId = nextLeadId();
    const seedLeadId = nextLeadId();
    const person = personFor(leadId);
    await MetaLeadAd.create({
      id: randomUUID(),
      metaLeadId: seedLeadId,
      pageId: PAGE_ID,
      formId: FORM_ID,
      formName: 'Rooftop Solar Form'
    });
    await storeEvent(leadId);

    const fetchCalls: Array<{ id: string; pageId: string | null }> = [];
    const summary = await runMetaLeadWebhookBatch(
      processorOptions([leadId], {
        fetchLead: async (id, config) => {
          fetchCalls.push({ id, pageId: config.pageId });
          return leadRecord(id, person);
        }
      })
    );

    assert.equal(summary.claimed, 1);
    assert.equal(summary.processed, 1);
    assert.deepEqual(fetchCalls, [{ id: leadId, pageId: PAGE_ID }]);

    const stored = await MetaLeadAd.findOne({ where: { metaLeadId: leadId } });
    assert.ok(stored);
    assert.equal(stored!.pageId, PAGE_ID);
    assert.equal(stored!.formId, FORM_ID);
    assert.equal(stored!.formName, 'Rooftop Solar Form');
    assert.equal(stored!.fullName, person.name);
    assert.equal(stored!.phoneNumber, person.phone);
    assert.equal(stored!.email, person.email);
    assert.equal(stored!.adId, 'ad-step6');
    assert.equal(stored!.campaignName, 'Step 6 Campaign');
    assert.deepEqual(
      (stored!.fieldData as Array<{ name: string }>).map((field) => field.name),
      ['full_name', 'phone_number', 'email', 'roof_type']
    );
    assert.equal((await readEvent(leadId)).processing_status, 'processed');
  });

  it('stores a duplicate webhook notification once and processes it once', async () => {
    const leadId = nextLeadId();
    let notified = 0;
    const { server, baseUrl } = await listen(() => {
      notified += 1;
    });
    try {
      const body = webhookBody(leadId);
      assert.equal((await postWebhook(baseUrl, body)).status, 200);
      assert.equal((await postWebhook(baseUrl, body)).status, 200);
      assert.equal((await readEvents(leadId)).length, 1);
      assert.equal(notified, 1);
    } finally {
      await closeServer(server);
    }

    let fetches = 0;
    const options = processorOptions([leadId], {
      fetchLead: async (id) => {
        fetches += 1;
        return leadRecord(id);
      }
    });
    await runMetaLeadWebhookBatch(options);
    await runMetaLeadWebhookBatch(options);
    assert.equal(fetches, 1);
    assert.equal(await MetaLeadAd.count({ where: { metaLeadId: leadId } }), 1);
  });

  it('updates an existing lead from manual sync instead of inserting a duplicate', async () => {
    const leadId = nextLeadId();
    await MetaLeadAd.create({
      id: randomUUID(),
      metaLeadId: leadId,
      pageId: PAGE_ID,
      formId: FORM_ID,
      formName: 'Manual Sync Form',
      fullName: 'Old Name'
    });
    await storeEvent(leadId);
    const person = personFor(leadId);

    const summary = await runMetaLeadWebhookBatch(
      processorOptions([leadId], { fetchLead: async (id) => leadRecord(id, person) })
    );
    assert.equal(summary.processed, 1);

    const rows = await MetaLeadAd.findAll({ where: { metaLeadId: leadId } });
    assert.equal(rows.length, 1);
    assert.equal(rows[0].fullName, person.name);
    assert.equal(rows[0].formName, 'Manual Sync Form');
  });

  describe('retries and authentication', () => {
    it('uses 8 attempts with exponential backoff capped at one hour', () => {
      assert.equal(META_LEAD_WEBHOOK_DEFAULTS.maxAttempts, 8);
      const minutes = [1, 2, 3, 4, 5, 6, 7, 8].map((attempt) => retryDelayMs(attempt) / MINUTE);
      assert.deepEqual(minutes, [1, 2, 4, 8, 16, 32, 60, 60]);
      assert.equal(retryDelayMs(20), 60 * MINUTE);
    });

    it('retries a transient Graph failure with backoff and then succeeds', async () => {
      const leadId = nextLeadId();
      await storeEvent(leadId);
      let calls = 0;
      const options = processorOptions([leadId], {
        fetchLead: async (id) => {
          calls += 1;
          if (calls === 1) {
            throw new MetaGraphApiError({
              message: 'Meta Graph API rate limit reached',
              status: 429,
              code: 4,
              retryable: true,
              kind: 'rate_limit'
            });
          }
          return leadRecord(id);
        }
      });

      const first = await runMetaLeadWebhookBatch(options);
      assert.equal(first.retried, 1);
      const pending = await readEvent(leadId);
      assert.equal(pending.processing_status, 'pending');
      assert.equal(pending.attempts, 1);
      assert.equal(pending.last_error, 'graph:rate_limit status=429 code=4');
      assert.ok(pending.next_attempt_at && new Date(pending.next_attempt_at).getTime() > Date.now());

      const notDue = await runMetaLeadWebhookBatch(options);
      assert.equal(notDue.claimed, 0);

      await makeDue(leadId);
      const second = await runMetaLeadWebhookBatch(options);
      assert.equal(second.processed, 1);
      const done = await readEvent(leadId);
      assert.equal(done.processing_status, 'processed');
      assert.equal(done.attempts, 2);
      assert.equal(done.last_error, null);
      assert.equal(done.next_attempt_at, null);
    });

    it('schedules the 7th retry one hour out (cap) and fails on the 8th attempt', async () => {
      const leadId = nextLeadId();
      await storeEvent(leadId);
      const options = processorOptions([leadId], {
        retryBaseMs: META_LEAD_WEBHOOK_DEFAULTS.retryBaseMs,
        fetchLead: async () => {
          throw graphError('timeout');
        }
      });

      await sequelize.query(`UPDATE meta_webhook_events SET attempts = 6 WHERE leadgen_id = :leadId`, {
        replacements: { leadId }
      });
      const before = Date.now();
      await runMetaLeadWebhookBatch(options);
      const seventh = await readEvent(leadId);
      assert.equal(seventh.processing_status, 'pending');
      assert.equal(seventh.attempts, 7);
      const delay = new Date(seventh.next_attempt_at as Date).getTime() - before;
      assert.ok(delay > 59 * MINUTE && delay < 61 * MINUTE, `delay ${delay}`);

      await makeDue(leadId);
      await runMetaLeadWebhookBatch(options);
      const eighth = await readEvent(leadId);
      assert.equal(eighth.processing_status, 'failed');
      assert.equal(eighth.attempts, 8);
      assert.equal(eighth.last_error, 'graph:timeout; attempts exhausted');
      assert.equal(String(eighth.last_error).includes(PAGE_TOKEN), false);
      await makeDue(leadId);
      assert.equal((await runMetaLeadWebhookBatch(options)).claimed, 0);
    });

    it('stops retrying once a custom attempt limit is reached', async () => {
      const leadId = nextLeadId();
      await storeEvent(leadId);
      const options = processorOptions([leadId], {
        maxAttempts: 2,
        retryBaseMs: 60_000,
        fetchLead: async () => {
          throw new MetaGraphApiError({ message: 'Meta Graph API request failed', kind: 'network', retryable: true });
        }
      });

      await runMetaLeadWebhookBatch(options);
      assert.equal((await readEvent(leadId)).processing_status, 'pending');
      await makeDue(leadId);
      await runMetaLeadWebhookBatch(options);
      const failed = await readEvent(leadId);
      assert.equal(failed.processing_status, 'failed');
      assert.equal(failed.attempts, 2);
      assert.equal(failed.last_error, 'graph:network; attempts exhausted');
      assert.equal((await runMetaLeadWebhookBatch(options)).claimed, 0);
    });

    it('fails permanently on a permission error without retrying', async () => {
      const leadId = nextLeadId();
      await storeEvent(leadId);
      let calls = 0;
      const options = processorOptions([leadId], {
        retryBaseMs: 0,
        fetchLead: async () => {
          calls += 1;
          throw new MetaGraphApiError({
            message: 'Meta Graph API permission denied for this page token',
            status: 403,
            code: 200,
            kind: 'permission'
          });
        }
      });

      const summary = await runMetaLeadWebhookBatch(options);
      assert.equal(summary.failed, 1);
      const row = await readEvent(leadId);
      assert.equal(row.processing_status, 'failed');
      assert.equal(row.attempts, 1);
      assert.equal(row.last_error, 'graph:permission status=403 code=200');
      assert.equal((await runMetaLeadWebhookBatch(options)).claimed, 0);
      assert.equal(calls, 1);
    });

    it('fails permanently on missing MANAGE_LEADS, inaccessible Page, and wrong token type', async () => {
      for (const kind of ['missing_lead_task', 'page_not_accessible', 'wrong_token_type'] as const) {
        const leadId = nextLeadId();
        await storeEvent(leadId);
        const summary = await runMetaLeadWebhookBatch(
          processorOptions([leadId], {
            retryBaseMs: 0,
            fetchLead: async () => {
              throw graphError(kind, { code: 190 });
            }
          })
        );
        assert.equal(summary.failed, 1, kind);
        assert.equal(summary.authFailure, null, kind);
        const row = await readEvent(leadId);
        assert.equal(row.processing_status, 'failed');
        assert.equal(row.last_error, `graph:${kind} code=190`);
      }
    });

    it('fails permanently when Graph reports the lead object does not exist', async () => {
      const leadId = nextLeadId();
      await storeEvent(leadId);
      await runMetaLeadWebhookBatch(
        processorOptions([leadId], {
          fetchLead: async () => {
            throw new MetaGraphApiError({
              message: 'Unsupported get request',
              status: 400,
              code: 100,
              subcode: 33,
              kind: 'graph_error'
            });
          }
        })
      );
      const row = await readEvent(leadId);
      assert.equal(row.processing_status, 'failed');
      assert.equal(row.last_error, 'graph:graph_error status=400 code=100 subcode=33');
    });

    it('retries Meta 5xx and transient database errors; fails on data errors', async () => {
      const serverLead = nextLeadId();
      const transientLead = nextLeadId();
      const dataLead = nextLeadId();
      for (const id of [serverLead, transientLead, dataLead]) await storeEvent(id);

      await runMetaLeadWebhookBatch(
        processorOptions([serverLead], {
          fetchLead: async () => {
            throw new MetaGraphApiError({ message: 'x', kind: 'graph_error', status: 503, retryable: true });
          }
        })
      );
      assert.equal((await readEvent(serverLead)).processing_status, 'pending');

      const failingStore = (error: Error) => ({
        upsert: async () => {
          throw error;
        }
      });
      const connection = Object.assign(new Error('connect ECONNREFUSED'), { name: 'SequelizeConnectionError' });
      await runMetaLeadWebhookBatch(
        processorOptions([transientLead], {
          fetchLead: async (id) => leadRecord(id),
          findFormName: async () => null,
          store: failingStore(connection)
        })
      );
      const transient = await readEvent(transientLead);
      assert.equal(transient.processing_status, 'pending');
      assert.equal(transient.last_error, 'error:SequelizeConnectionError');

      const tooLong = Object.assign(new Error('value too long'), {
        name: 'SequelizeDatabaseError',
        parent: { code: '22001' }
      });
      await runMetaLeadWebhookBatch(
        processorOptions([dataLead], {
          fetchLead: async (id) => leadRecord(id),
          findFormName: async () => null,
          store: failingStore(tooLong)
        })
      );
      const data = await readEvent(dataLead);
      assert.equal(data.processing_status, 'failed');
      assert.equal(data.last_error, 'error:SequelizeDatabaseError code=22001');
    });

    it('pauses on an expired token without consuming attempts and leaves later events untouched', async () => {
      const first = nextLeadId();
      const second = nextLeadId();
      await storeEvent(first);
      await storeEvent(second);
      const fetched: string[] = [];

      const summary = await runMetaLeadWebhookBatch(
        processorOptions([first, second], {
          fetchLead: async (id) => {
            fetched.push(id);
            throw graphError('expired_token', { status: 401, code: 190 });
          }
        })
      );

      assert.equal(summary.claimed, 1);
      assert.equal(summary.released, 1);
      assert.equal(summary.failed + summary.retried + summary.processed, 0);
      assert.equal(summary.authFailure, 'graph:expired_token status=401 code=190');
      assert.deepEqual(fetched, [first]);

      const released = await readEvent(first);
      assert.equal(released.processing_status, 'pending');
      assert.equal(released.attempts, 0);
      assert.equal(released.next_attempt_at, null);
      assert.equal(released.last_error, 'auth_paused; graph:expired_token status=401 code=190');
      const untouched = await readEvent(second);
      assert.equal(untouched.processing_status, 'pending');
      assert.equal(untouched.attempts, 0);
    });

    it('worker pauses claiming on auth failure, rechecks on schedule, and resumes automatically', async () => {
      const leadId = nextLeadId();
      await storeEvent(leadId);
      let clock = Date.now();
      let tokenValid = false;
      let authChecks = 0;
      const fetched: string[] = [];
      const worker = createMetaLeadWebhookWorker(
        processorOptions([leadId], {
          now: () => clock,
          authRecheckMs: 5 * MINUTE,
          checkAuth: async () => {
            authChecks += 1;
            if (!tokenValid) throw graphError('expired_token', { code: 190 });
          },
          fetchLead: async (id) => {
            fetched.push(id);
            if (!tokenValid) throw graphError('expired_token', { code: 190 });
            return leadRecord(id);
          }
        } as Partial<MetaLeadWebhookProcessorOptions>)
      );

      const capture = captureLogs();
      try {
        const firstRun = await worker.runOnce();
        assert.equal(firstRun?.authFailure, 'graph:expired_token code=190');
        let state = worker.getState();
        assert.equal(state.authPause.paused, true);
        assert.equal(state.authPause.reason, 'graph:expired_token code=190');

        assert.equal(await worker.runOnce(), null);
        assert.equal(authChecks, 0, 'no recheck before the recheck time');
        assert.equal(fetched.length, 1, 'no claims while paused');

        clock += 5 * MINUTE;
        assert.equal(await worker.runOnce(), null);
        assert.equal(authChecks, 1);
        assert.equal(worker.getState().authPause.paused, true);
        assert.equal(fetched.length, 1);

        tokenValid = true;
        clock += 5 * MINUTE;
        const resumed = await worker.runOnce();
        assert.equal(authChecks, 2);
        assert.equal(resumed?.processed, 1);
        state = worker.getState();
        assert.equal(state.authPause.paused, false);
        assert.equal((await readEvent(leadId)).attempts, 1);
      } finally {
        capture.restore();
        await worker.stop();
      }

      const output = capture.lines.join('\n');
      assert.ok(output.includes('Meta leadgen webhook worker paused'));
      assert.ok(output.includes('Meta leadgen webhook worker resumed'));
      for (const secret of [PAGE_TOKEN, SYSTEM_TOKEN, 'access_token']) {
        assert.equal(output.includes(secret), false, `log leaked ${secret}`);
        assert.equal(JSON.stringify(worker.getState()).includes(secret), false);
      }
    });
  });

  describe('ID and response validation', () => {
    it('fails malformed leadgen and form ids without calling the Graph API', async () => {
      const badLead = `${RUN}abc`;
      const badForm = nextLeadId();
      await storeEvent(badLead);
      await storeEvent(badForm, PAGE_ID, 'form/../me');
      let fetches = 0;
      const summary = await runMetaLeadWebhookBatch(
        processorOptions([badLead, badForm], {
          fetchLead: async (id) => {
            fetches += 1;
            return leadRecord(id);
          }
        })
      );
      assert.equal(summary.failed, 2);
      assert.equal(fetches, 0);
      assert.equal((await readEvent(badLead)).last_error, 'invalid_leadgen_id');
      assert.equal((await readEvent(badForm)).last_error, 'invalid_form_id');
      assert.equal(await MetaLeadAd.count({ where: { metaLeadId: [badLead, badForm] } }), 0);
    });

    it('rejects missing, mismatched, and list-style Graph responses', async () => {
      const cases: Array<[string, (id: string) => unknown]> = [
        ['missing_response_id', () => ({ field_data: [] })],
        ['missing_response_id', () => ({ id: '', field_data: [] })],
        ['lead_id_mismatch', () => ({ id: '999999999999', field_data: [] })],
        ['lead_id_mismatch', (id) => ({ id: ` ${id}`, field_data: [] })],
        ['invalid_graph_response', (id) => ({ data: [{ id }] })],
        ['invalid_graph_response', (id) => [{ id }]],
        ['invalid_graph_response', () => null]
      ];
      for (const [reason, respond] of cases) {
        const leadId = nextLeadId();
        await storeEvent(leadId);
        let upserts = 0;
        await runMetaLeadWebhookBatch(
          processorOptions([leadId], {
            fetchLead: async (id) => respond(id) as MetaLeadRecord,
            store: {
              upsert: async () => {
                upserts += 1;
                return 'inserted';
              }
            }
          })
        );
        const row = await readEvent(leadId);
        assert.equal(row.processing_status, 'failed', reason);
        assert.equal(row.last_error, reason);
        assert.equal(upserts, 0);
      }
    });
  });

  describe('concurrency and leases', () => {
    it('recovers events after a restart, including claims abandoned mid-processing', async () => {
      const pendingLead = nextLeadId();
      const abandonedLead = nextLeadId();
      await storeEvent(pendingLead);
      await storeEvent(abandonedLead);

      const crashed = await claimNextLeadgenEvent(processorOptions([abandonedLead]));
      assert.ok(crashed);
      await sequelize.query(
        `UPDATE meta_webhook_events SET processing_started_at = NOW() - INTERVAL '1 hour' WHERE leadgen_id = :leadId`,
        { replacements: { leadId: abandonedLead } }
      );

      const restarted = createMetaLeadWebhookWorker(
        processorOptions([pendingLead, abandonedLead], {
          fetchLead: async (id) => leadRecord(id)
        })
      );
      const summary = await restarted.runOnce();
      assert.ok(summary);
      assert.equal(summary!.recovered, 1);
      assert.equal(summary!.processed, 2);

      const recovered = await readEvent(abandonedLead);
      assert.equal(recovered.processing_status, 'processed');
      assert.equal(recovered.attempts, 2);
      assert.equal((await readEvent(pendingLead)).processing_status, 'processed');

      const stale = await finishLeadgenEvent(crashed!, { status: 'failed', reason: 'late' });
      assert.equal(stale.recorded, false);
      assert.equal((await readEvent(abandonedLead)).processing_status, 'processed');
    });

    it('processes an event only once when workers run concurrently', async () => {
      const leadId = nextLeadId();
      await storeEvent(leadId);
      let fetches = 0;
      const options = processorOptions([leadId], {
        fetchLead: async (id) => {
          fetches += 1;
          await new Promise((resolve) => setTimeout(resolve, 200));
          return leadRecord(id);
        }
      });

      const results = await Promise.all([
        runMetaLeadWebhookBatch(options),
        runMetaLeadWebhookBatch(options),
        runMetaLeadWebhookBatch(options)
      ]);
      assert.equal(results.reduce((total, result) => total + result.claimed, 0), 1);
      assert.equal(fetches, 1);
      assert.equal((await readEvent(leadId)).processing_status, 'processed');
      assert.equal(await MetaLeadAd.count({ where: { metaLeadId: leadId } }), 1);
    });

    it('splits a backlog across simultaneous workers with each event processed exactly once', async () => {
      const leadIds = Array.from({ length: 8 }, () => nextLeadId());
      for (const id of leadIds) await storeEvent(id);
      const fetchCounts = new Map<string, number>();
      const options = processorOptions(leadIds, {
        batchSize: 10,
        fetchLead: async (id) => {
          fetchCounts.set(id, (fetchCounts.get(id) || 0) + 1);
          await new Promise((resolve) => setTimeout(resolve, 30));
          return leadRecord(id);
        }
      });

      const results = await Promise.all([1, 2, 3].map(() => runMetaLeadWebhookBatch(options)));
      const totals = results.reduce(
        (sum, result) => ({ claimed: sum.claimed + result.claimed, processed: sum.processed + result.processed }),
        { claimed: 0, processed: 0 }
      );
      assert.deepEqual(totals, { claimed: 8, processed: 8 });
      assert.ok(results.filter((result) => result.claimed > 0).length >= 2, 'work was shared');
      for (const id of leadIds) {
        assert.equal(fetchCounts.get(id), 1);
        assert.equal((await readEvent(id)).processing_status, 'processed');
      }
    });

    it('claims each event just before processing it, so later events never sit in a stale lease', async () => {
      const first = nextLeadId();
      const second = nextLeadId();
      await storeEvent(first);
      await sequelize.query(
        `UPDATE meta_webhook_events SET received_at = NOW() - INTERVAL '1 minute' WHERE leadgen_id = :first`,
        { replacements: { first } }
      );
      await storeEvent(second);
      let secondStatusDuringFirst: string | null = null;
      let firstFinishedAt = 0;
      let secondClaimedAt: number | null = null;

      await runMetaLeadWebhookBatch(
        processorOptions([first, second], {
          fetchLead: async (id) => {
            if (id === first) {
              secondStatusDuringFirst = (await readEvent(second)).processing_status;
              await new Promise((resolve) => setTimeout(resolve, 150));
              firstFinishedAt = Date.now();
            } else {
              const row = await readEvent(second);
              secondClaimedAt = new Date(row.processing_started_at as Date).getTime();
            }
            return leadRecord(id);
          }
        })
      );

      assert.equal(secondStatusDuringFirst, 'pending');
      assert.ok(secondClaimedAt != null && secondClaimedAt >= firstFinishedAt - 50);
    });

    it('counts a lost lease separately and never logs it as processed', async () => {
      const leadId = nextLeadId();
      await storeEvent(leadId);
      const capture = captureLogs();
      let summary: Awaited<ReturnType<typeof runMetaLeadWebhookBatch>>;
      try {
        summary = await runMetaLeadWebhookBatch(
          processorOptions([leadId], {
            batchSize: 1,
            fetchLead: async (id) => {
              await sequelize.query(
                `UPDATE meta_webhook_events SET processing_started_at = NOW() - INTERVAL '1 hour' WHERE leadgen_id = :id`,
                { replacements: { id } }
              );
              assert.equal(await recoverStaleLeadgenEvents({ leadgenIds: [id], staleAfterMs: 1000 }), 1);
              return leadRecord(id);
            }
          })
        );
      } finally {
        capture.restore();
      }

      assert.equal(summary.claimed, 1);
      assert.equal(summary.leaseLost, 1);
      assert.equal(summary.processed, 0);
      const output = capture.lines.join('\n');
      assert.ok(output.includes('lease lost'));
      assert.equal(output.includes('Meta leadgen webhook event processed'), false);
      const row = await readEvent(leadId);
      assert.equal(row.processing_status, 'pending');
      assert.equal(row.last_error, 'processing_timeout');
    });
  });

  describe('worker shutdown', () => {
    it('stops scheduling and clears timers; trigger after stop is a no-op', async () => {
      const leadId = nextLeadId();
      await storeEvent(leadId);
      let fetches = 0;
      const worker = createMetaLeadWebhookWorker({
        ...processorOptions([leadId], { fetchLead: async (id) => (fetches++, leadRecord(id)) }),
        intervalMs: 1000,
        triggerDelayMs: 50
      });
      worker.start();
      assert.equal(await worker.stop(), 'idle');
      worker.trigger();
      worker.start();
      await new Promise((resolve) => setTimeout(resolve, 1300));
      assert.equal(fetches, 0);
      assert.equal(await worker.runOnce(), null);
      assert.equal((await readEvent(leadId)).processing_status, 'pending');
      assert.equal(await worker.stop(), 'idle', 'repeated stop is safe');
      await sequelize.query(`UPDATE meta_webhook_events SET processing_status = 'ignored' WHERE leadgen_id = :leadId`, {
        replacements: { leadId }
      });
    });

    it('lets the in-flight event finish within the bound and claims nothing new', async () => {
      const first = nextLeadId();
      const second = nextLeadId();
      await storeEvent(first);
      await storeEvent(second);
      let release: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const fetched: string[] = [];
      const worker = createMetaLeadWebhookWorker(
        processorOptions([first, second], {
          fetchLead: async (id) => {
            fetched.push(id);
            await gate;
            return leadRecord(id);
          }
        })
      );
      const run = worker.runOnce();
      await waitFor(async () => fetched.length === 1);
      const stopping = worker.stop(3000);
      setTimeout(release, 100);
      assert.equal(await stopping, 'drained');
      await run;
      assert.equal(fetched.length, 1);
      const statuses = [(await readEvent(first)).processing_status, (await readEvent(second)).processing_status];
      assert.deepEqual(statuses.sort(), ['pending', 'processed']);
      await sequelize.query(
        `UPDATE meta_webhook_events SET processing_status = 'ignored' WHERE leadgen_id IN (:ids) AND processing_status = 'pending'`,
        { replacements: { ids: [first, second] } }
      );
    });

    it('leaves an event that outlives the bound for stale recovery', async () => {
      const leadId = nextLeadId();
      await storeEvent(leadId);
      let release: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      let started = false;
      const worker = createMetaLeadWebhookWorker(
        processorOptions([leadId], {
          fetchLead: async (id) => {
            started = true;
            await gate;
            return leadRecord(id);
          }
        })
      );
      const run = worker.runOnce();
      await waitFor(async () => started);
      assert.equal(await worker.stop(50), 'timeout');
      assert.equal((await readEvent(leadId)).processing_status, 'processing');
      release();
      await run;
    });
  });

  it('ignores an event for an unexpected Page without calling the Graph API', async () => {
    const leadId = nextLeadId();
    await storeEvent(leadId, OTHER_PAGE_ID);
    let fetches = 0;
    const summary = await runMetaLeadWebhookBatch(
      processorOptions([leadId], {
        fetchLead: async (id) => {
          fetches += 1;
          return leadRecord(id);
        }
      })
    );
    assert.equal(summary.ignored, 1);
    assert.equal(fetches, 0);
    const row = await readEvent(leadId);
    assert.equal(row.processing_status, 'ignored');
    assert.equal(row.last_error, 'unexpected_page');
    assert.equal(await MetaLeadAd.count({ where: { metaLeadId: leadId } }), 0);
  });

  it('leaves events pending while Lead Ads is not configured', async () => {
    const leadId = nextLeadId();
    await storeEvent(leadId);
    const summary = await runMetaLeadWebhookBatch(
      processorOptions([leadId], {
        getConfig: () => ({ ...testConfig(), configured: false }),
        fetchLead: async (id) => leadRecord(id)
      })
    );
    assert.equal(summary.skipped, 'not_configured');
    const row = await readEvent(leadId);
    assert.equal(row.processing_status, 'pending');
    assert.equal(row.attempts, 0);
    await sequelize.query(`UPDATE meta_webhook_events SET processing_status = 'ignored' WHERE leadgen_id = :leadId`, {
      replacements: { leadId }
    });
  });

  it('never writes processed leads to calling_leads', async () => {
    const leadId = nextLeadId();
    const person = personFor(leadId);
    await storeEvent(leadId);
    await runMetaLeadWebhookBatch(
      processorOptions([leadId], { fetchLead: async (id) => leadRecord(id, person) })
    );
    assert.equal((await readEvent(leadId)).processing_status, 'processed');
    const matches = await CallingLead.count({
      where: {
        [Op.or]: [
          { mobile: { [Op.in]: [person.phone, person.phoneDigits, person.phoneDigits.slice(-10)] } },
          { mobileNormalized: { [Op.in]: [person.phoneDigits, person.phoneDigits.slice(-10)] } }
        ]
      }
    });
    assert.equal(matches, 0);

    for (const file of ['webhookLeadProcessor.ts', 'webhookLeadWorker.ts', 'webhookEventAdmin.ts']) {
      const source = readFileSync(path.join(__dirname, file), 'utf8');
      assert.equal(/calling_leads|CallingLead/.test(source), false, `${file} must not touch calling_leads`);
    }
  });

  it('logs no credentials, contact details, or raw lead payloads', async () => {
    const okLead = nextLeadId();
    const failingLead = nextLeadId();
    const person = personFor(okLead);
    await storeEvent(okLead);
    await storeEvent(failingLead);

    const capture = captureLogs();
    try {
      await runMetaLeadWebhookBatch(
        processorOptions([okLead, failingLead], {
          fetchLead: async (id) => {
            if (id === failingLead) {
              const error = new Error(`boom ${person.email} ${person.phone} access_token=${PAGE_TOKEN}`);
              error.name = 'SequelizeDatabaseError';
              throw error;
            }
            return leadRecord(id, person);
          }
        })
      );
    } finally {
      capture.restore();
    }

    const output = capture.lines.join('\n');
    assert.ok(output.includes('Meta leadgen webhook event processed'));
    assert.ok(output.includes('Meta leadgen webhook event not processed'));
    for (const secret of [PAGE_TOKEN, SYSTEM_TOKEN, person.email, person.phone, person.name, 'field_data', 'RCC']) {
      assert.equal(output.includes(secret), false, `log leaked ${secret}`);
    }
    const failedRow = await readEvent(failingLead);
    assert.equal(failedRow.last_error, 'error:SequelizeDatabaseError');
    for (const secret of [PAGE_TOKEN, person.email, person.phone]) {
      assert.equal(String(failedRow.last_error).includes(secret), false);
    }
  });
});
