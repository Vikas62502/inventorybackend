import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { after, before, describe, it } from 'node:test';
import express from 'express';
import { createMetaWebhookRouter } from '../../routes/metaWebhookRoutes';
import { signMetaWebhookBody } from './cryptoSafe';
import { extractMetaWebhookEvents } from './parsePayload';
import type { ExtractedMetaWebhookEvent } from './parsePayload';
import type { PersistMetaWebhookEvents } from './persistEvents';

const VERIFY_TOKEN = 'test-verify-token';
const APP_SECRET = 'test-app-secret';

type MemoryRow = ExtractedMetaWebhookEvent;

const createMemoryPersist = () => {
  const rows: MemoryRow[] = [];
  const persist: PersistMetaWebhookEvents = async (events) => {
    let inserted = 0;
    let duplicates = 0;
    for (const event of events) {
      const duplicate = rows.some((row) => {
        if (event.leadgenId) return row.leadgenId === event.leadgenId;
        return row.payloadHash === event.payloadHash;
      });
      if (duplicate) {
        duplicates += 1;
        continue;
      }
      rows.push(event);
      inserted += 1;
    }
    return { inserted, duplicates };
  };
  return { rows, persist };
};

const listen = (persist: PersistMetaWebhookEvents): Promise<{ server: Server; baseUrl: string }> =>
  new Promise((resolve) => {
    const app = express();
    app.use(
      '/api/webhooks/meta',
      express.raw({ type: () => true, limit: '2mb' }),
      createMetaWebhookRouter(persist)
    );
    app.use(express.json());
    app.post('/api/echo', (req, res) => {
      res.json(req.body);
    });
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

describe('Meta Lead Ads webhook', () => {
  const previousVerify = process.env.META_WEBHOOK_VERIFY_TOKEN;
  const previousSecret = process.env.META_APP_SECRET;

  before(() => {
    process.env.META_WEBHOOK_VERIFY_TOKEN = VERIFY_TOKEN;
    process.env.META_APP_SECRET = APP_SECRET;
  });

  after(() => {
    if (previousVerify === undefined) delete process.env.META_WEBHOOK_VERIFY_TOKEN;
    else process.env.META_WEBHOOK_VERIFY_TOKEN = previousVerify;
    if (previousSecret === undefined) delete process.env.META_APP_SECRET;
    else process.env.META_APP_SECRET = previousSecret;
  });

  it('returns hub.challenge for a valid GET verification request', async () => {
    const memory = createMemoryPersist();
    const { server, baseUrl } = await listen(memory.persist);
    try {
      const response = await fetch(
        `${baseUrl}/api/webhooks/meta?hub.mode=subscribe&hub.verify_token=${encodeURIComponent(VERIFY_TOKEN)}&hub.challenge=123456`
      );
      assert.equal(response.status, 200);
      assert.equal(await response.text(), '123456');
    } finally {
      await closeServer(server);
    }
  });

  it('returns 403 for an invalid verification token', async () => {
    const memory = createMemoryPersist();
    const { server, baseUrl } = await listen(memory.persist);
    try {
      const response = await fetch(
        `${baseUrl}/api/webhooks/meta?hub.mode=subscribe&hub.verify_token=wrong-token&hub.challenge=123456`
      );
      assert.equal(response.status, 403);
      const text = await response.text();
      assert.equal(text.includes(VERIFY_TOKEN), false);
    } finally {
      await closeServer(server);
    }
  });

  it('handles missing verification parameters safely', async () => {
    const memory = createMemoryPersist();
    const { server, baseUrl } = await listen(memory.persist);
    try {
      const response = await fetch(`${baseUrl}/api/webhooks/meta`);
      assert.equal(response.status, 403);
    } finally {
      await closeServer(server);
    }
  });

  it('accepts a valid POST signature and persists the event', async () => {
    const memory = createMemoryPersist();
    const { server, baseUrl } = await listen(memory.persist);
    try {
      const body = JSON.stringify({
        object: 'page',
        entry: [
          {
            id: 'PAGE_ID',
            time: 1765360000,
            changes: [
              {
                field: 'leadgen',
                value: {
                  leadgen_id: 'LEAD_1',
                  page_id: 'PAGE_ID',
                  form_id: 'FORM_ID',
                  ad_id: 'AD_ID'
                }
              }
            ]
          }
        ]
      });
      const response = await fetch(`${baseUrl}/api/webhooks/meta`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Hub-Signature-256': signMetaWebhookBody(body, APP_SECRET)
        },
        body
      });
      assert.equal(response.status, 200);
      assert.equal(memory.rows.length, 1);
      assert.equal(memory.rows[0].leadgenId, 'LEAD_1');
      assert.equal(memory.rows[0].formId, 'FORM_ID');
      assert.equal(memory.rows[0].adId, 'AD_ID');
    } finally {
      await closeServer(server);
    }
  });

  it('rejects an invalid POST signature', async () => {
    const memory = createMemoryPersist();
    const { server, baseUrl } = await listen(memory.persist);
    try {
      const body = JSON.stringify({ object: 'page', entry: [] });
      const response = await fetch(`${baseUrl}/api/webhooks/meta`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Hub-Signature-256': signMetaWebhookBody(body, 'other-secret')
        },
        body
      });
      assert.equal(response.status, 401);
      assert.equal(memory.rows.length, 0);
    } finally {
      await closeServer(server);
    }
  });

  it('rejects a missing POST signature', async () => {
    const memory = createMemoryPersist();
    const { server, baseUrl } = await listen(memory.persist);
    try {
      const body = JSON.stringify({ object: 'page', entry: [] });
      const response = await fetch(`${baseUrl}/api/webhooks/meta`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body
      });
      assert.equal(response.status, 401);
      assert.equal(memory.rows.length, 0);
    } finally {
      await closeServer(server);
    }
  });

  it('handles multiple lead events in one request', async () => {
    const memory = createMemoryPersist();
    const { server, baseUrl } = await listen(memory.persist);
    try {
      const body = JSON.stringify({
        object: 'page',
        entry: [
          {
            id: 'PAGE_A',
            time: 1,
            changes: [
              { field: 'leadgen', value: { leadgen_id: 'LEAD_A', page_id: 'PAGE_A', form_id: 'F1' } },
              { field: 'leadgen', value: { leadgen_id: 'LEAD_B', page_id: 'PAGE_A', form_id: 'F1' } }
            ]
          },
          {
            id: 'PAGE_B',
            time: 2,
            changes: [
              { field: 'leadgen', value: { leadgen_id: 'LEAD_C', page_id: 'PAGE_B', ad_id: 'AD9' } }
            ]
          }
        ]
      });
      const response = await fetch(`${baseUrl}/api/webhooks/meta`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Hub-Signature-256': signMetaWebhookBody(body, APP_SECRET)
        },
        body
      });
      assert.equal(response.status, 200);
      assert.deepEqual(
        memory.rows.map((row) => row.leadgenId),
        ['LEAD_A', 'LEAD_B', 'LEAD_C']
      );
    } finally {
      await closeServer(server);
    }
  });

  it('does not insert duplicate lead events twice', async () => {
    const memory = createMemoryPersist();
    const { server, baseUrl } = await listen(memory.persist);
    try {
      const body = JSON.stringify({
        object: 'page',
        entry: [
          {
            id: 'PAGE_ID',
            time: 1,
            changes: [{ field: 'leadgen', value: { leadgen_id: 'LEAD_DUP', page_id: 'PAGE_ID' } }]
          }
        ]
      });
      const headers = {
        'Content-Type': 'application/json',
        'X-Hub-Signature-256': signMetaWebhookBody(body, APP_SECRET)
      };
      const first = await fetch(`${baseUrl}/api/webhooks/meta`, { method: 'POST', headers, body });
      const second = await fetch(`${baseUrl}/api/webhooks/meta`, { method: 'POST', headers, body });
      assert.equal(first.status, 200);
      assert.equal(second.status, 200);
      assert.equal(memory.rows.length, 1);
    } finally {
      await closeServer(server);
    }
  });

  it('does not crash on invalid payloads', async () => {
    const memory = createMemoryPersist();
    const { server, baseUrl } = await listen(memory.persist);
    try {
      const invalidJson = '{not-json';
      const invalidResponse = await fetch(`${baseUrl}/api/webhooks/meta`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Hub-Signature-256': signMetaWebhookBody(invalidJson, APP_SECRET)
        },
        body: invalidJson
      });
      assert.equal(invalidResponse.status, 400);

      const unexpected = JSON.stringify({ hello: 'world' });
      const unexpectedResponse = await fetch(`${baseUrl}/api/webhooks/meta`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Hub-Signature-256': signMetaWebhookBody(unexpected, APP_SECRET)
        },
        body: unexpected
      });
      assert.equal(unexpectedResponse.status, 200);
      assert.equal(memory.rows.length, 1);
      assert.equal(memory.rows[0].processingStatus, 'ignored');

      const extracted = extractMetaWebhookEvents(null);
      assert.equal(extracted.length, 1);
    } finally {
      await closeServer(server);
    }
  });

  it('does not acknowledge when persistence fails', async () => {
    const persist: PersistMetaWebhookEvents = async () => {
      throw new Error('database unavailable');
    };
    const { server, baseUrl } = await listen(persist);
    try {
      const body = JSON.stringify({
        object: 'page',
        entry: [
          {
            id: 'PAGE_ID',
            changes: [{ field: 'leadgen', value: { leadgen_id: 'LEAD_FAIL' } }]
          }
        ]
      });
      const response = await fetch(`${baseUrl}/api/webhooks/meta`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Hub-Signature-256': signMetaWebhookBody(body, APP_SECRET)
        },
        body
      });
      assert.equal(response.status, 500);
      const payload = (await response.json()) as { success?: boolean };
      assert.equal(payload.success, false);
    } finally {
      await closeServer(server);
    }
  });

  it('verifies the signature against the exact raw body bytes', async () => {
    const memory = createMemoryPersist();
    const { server, baseUrl } = await listen(memory.persist);
    try {
      const raw = '{"object":"page","entry":[{"id":"PAGE_ID","changes":[{"field":"leadgen","value":{"leadgen_id":"LEAD_RAW","page_id":"PAGE_ID","note":"a\\/b"}}]}]}';
      const accepted = await fetch(`${baseUrl}/api/webhooks/meta`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'X-Hub-Signature-256': signMetaWebhookBody(raw, APP_SECRET)
        },
        body: raw
      });
      assert.equal(accepted.status, 200);
      assert.equal(memory.rows[0].leadgenId, 'LEAD_RAW');

      const reserialized = JSON.stringify(JSON.parse(raw));
      assert.notEqual(reserialized, raw);
      const rejected = await fetch(`${baseUrl}/api/webhooks/meta`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Hub-Signature-256': signMetaWebhookBody(reserialized, APP_SECRET)
        },
        body: raw
      });
      assert.equal(rejected.status, 401);
    } finally {
      await closeServer(server);
    }
  });

  it('accepts a quoted app secret after normalization', async () => {
    const previous = process.env.META_APP_SECRET;
    process.env.META_APP_SECRET = `'${APP_SECRET}'`;
    const memory = createMemoryPersist();
    const { server, baseUrl } = await listen(memory.persist);
    try {
      const body = JSON.stringify({
        object: 'page',
        entry: [
          {
            id: 'PAGE_ID',
            changes: [{ field: 'leadgen', value: { leadgen_id: 'LEAD_QUOTED', page_id: 'PAGE_ID' } }]
          }
        ]
      });
      const response = await fetch(`${baseUrl}/api/webhooks/meta`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Hub-Signature-256': ` ${signMetaWebhookBody(body, APP_SECRET)} `
        },
        body
      });
      assert.equal(response.status, 200);
    } finally {
      process.env.META_APP_SECRET = previous;
      await closeServer(server);
    }
  });

  it('rejects a modified request body signed for the original bytes', async () => {
    const memory = createMemoryPersist();
    const { server, baseUrl } = await listen(memory.persist);
    try {
      const original = JSON.stringify({
        object: 'page',
        entry: [{ id: 'PAGE_ID', changes: [{ field: 'leadgen', value: { leadgen_id: 'LEAD_MOD' } }] }]
      });
      const modified = original.replace('LEAD_MOD', 'LEAD_CHANGED');
      const response = await fetch(`${baseUrl}/api/webhooks/meta`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Hub-Signature-256': signMetaWebhookBody(original, APP_SECRET)
        },
        body: modified
      });
      assert.equal(response.status, 401);
      assert.equal(memory.rows.length, 0);
    } finally {
      await closeServer(server);
    }
  });

  it('rejects a malformed signature', async () => {
    const memory = createMemoryPersist();
    const { server, baseUrl } = await listen(memory.persist);
    try {
      const body = JSON.stringify({ object: 'page', entry: [] });
      const response = await fetch(`${baseUrl}/api/webhooks/meta`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Hub-Signature-256': 'sha256=not-a-valid-hex-signature'
        },
        body
      });
      assert.equal(response.status, 401);
      assert.equal(memory.rows.length, 0);
    } finally {
      await closeServer(server);
    }
  });

  it('rejects JSON whitespace and key-order differences against a signature of the original bytes', async () => {
    const memory = createMemoryPersist();
    const { server, baseUrl } = await listen(memory.persist);
    try {
      const compact = '{"object":"page","entry":[{"id":"PAGE_ID","changes":[{"field":"leadgen","value":{"leadgen_id":"LEAD_WS","page_id":"PAGE_ID"}}]}]}';
      const spaced = '{ "object": "page", "entry": [ { "id": "PAGE_ID", "changes": [ { "field": "leadgen", "value": { "page_id": "PAGE_ID", "leadgen_id": "LEAD_WS" } } ] } ] }';
      const rejected = await fetch(`${baseUrl}/api/webhooks/meta`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Hub-Signature-256': signMetaWebhookBody(compact, APP_SECRET)
        },
        body: spaced
      });
      assert.equal(rejected.status, 401);

      const accepted = await fetch(`${baseUrl}/api/webhooks/meta`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Hub-Signature-256': signMetaWebhookBody(spaced, APP_SECRET)
        },
        body: spaced
      });
      assert.equal(accepted.status, 200);
      assert.equal(memory.rows.length, 1);
    } finally {
      await closeServer(server);
    }
  });

  it('does not break JSON parsing on other routes', async () => {
    const memory = createMemoryPersist();
    const { server, baseUrl } = await listen(memory.persist);
    try {
      const response = await fetch(`${baseUrl}/api/echo`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ok: true })
      });
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { ok: true });
    } finally {
      await closeServer(server);
    }
  });
});
