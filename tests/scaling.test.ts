import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'net';
import { consistencyFor, dbContext, noteWrite, parseEndpoint, shardIndex, shouldUsePrimary } from '../config/dataTopology';
import { createLoginRateLimit } from '../middleware/loginRateLimit';
import { enqueueJob, jobQueueStats, registerJob } from '../utils/jobQueue';
import { rememberListResponse, sendCachedList, listCacheFlightKey } from '../utils/redisListCache';

process.env.REDIS_DISABLED = 'true';

async function serve(app: express.Express) {
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const { port } = server.address() as AddressInfo;
  return { base: `http://127.0.0.1:${port}`, close: () => server.close() };
}

test('CAP policy keeps writes and sensitive reads on the primary', () => {
  assert.equal(consistencyFor('POST', '/api/quotations'), 'strong');
  assert.equal(consistencyFor('GET', '/api/quotations?page=1'), 'eventual');
  assert.equal(consistencyFor('GET', '/api/quotations/1/payments'), 'strong');
  assert.equal(consistencyFor('GET', '/api/auth/me'), 'strong');
  assert.equal(shouldUsePrimary(), true);
  dbContext.run({ mode: 'eventual', actor: 'a' }, () => {
    assert.equal(shouldUsePrimary(), false);
    noteWrite('a');
    assert.equal(shouldUsePrimary(), true);
  });
});

test('shards are stable and endpoints parse', () => {
  assert.equal(shardIndex('dealer_1', 4), shardIndex('dealer_1', 4));
  assert.ok(shardIndex('dealer_1', 4) < 4);
  assert.deepEqual(parseEndpoint('replica.local:5433'), { host: 'replica.local', port: 5433 });
});

test('login rate limit blocks repeated failures and resets on success', async () => {
  const app = express();
  app.use(express.json());
  app.post('/login', createLoginRateLimit({ name: 't', perAccount: 3, perIp: 100, failuresOnly: true }), (req, res) => {
    res.status(req.body.password === 'ok' ? 200 : 401).json({});
  });
  const s = await serve(app);
  const login = async (password: string) =>
    (await fetch(`${s.base}/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'someone', password })
    })).status;
  try {
    assert.equal(await login('bad'), 401);
    assert.equal(await login('bad'), 401);
    assert.equal(await login('ok'), 200);
    for (let i = 0; i < 3; i++) assert.equal(await login('bad'), 401);
    assert.equal(await login('ok'), 429);
  } finally {
    s.close();
  }
});

test('job queue runs queued jobs', async () => {
  let seen = '';
  registerJob<string>('t-job', async (payload) => {
    seen = payload;
  });
  await enqueueJob('t-job', 'hello');
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(seen, 'hello');
  assert.equal(jobQueueStats().completed, 1);
});

test('cached responses are served compressed', async () => {
  const app = express();
  const body = { success: true, data: 'x'.repeat(4000) };
  app.get('/api/quotations', async (req, res) => {
    const scope = '/api/quotations';
    if (await sendCachedList(req, res, scope)) return;
    rememberListResponse(req, res, scope, undefined, await listCacheFlightKey(req, scope));
    res.json(body);
  });
  const s = await serve(app);
  try {
    await (await fetch(`${s.base}/api/quotations`)).json();
    await new Promise((r) => setTimeout(r, 50));
    const hit = await fetch(`${s.base}/api/quotations`, { headers: { 'accept-encoding': 'gzip' } });
    assert.equal(hit.headers.get('x-list-cache'), 'memory');
    assert.equal(hit.headers.get('content-encoding'), 'gzip');
    assert.deepEqual(await hit.json(), body);
  } finally {
    s.close();
  }
});
