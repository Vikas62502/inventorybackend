import assert from 'node:assert/strict';
import { randomUUID } from 'crypto';
import { createServer, type Server } from 'node:http';
import { after, before, describe, it } from 'node:test';
import express from 'express';
import jwt from 'jsonwebtoken';
import sequelize from '../../config/database';
import MetaLeadAd from '../../models/MetaLeadAd';
import { createMetaLeadAdsRouter } from '../../routes/metaLeadAdsRoutes';
import { removeTestAuthUsers, seedTestAuthUsers, type TestAuthUsers } from '../../tests/testDatabase';
import { MetaGraphApiError } from './graphClient';
import type { MetaLeadAdsControllerDeps } from '../../controllers/metaLeadAdsController';

const TEST_TOKEN = 'test-page-token-should-never-leak';
const FORM_ID = `step3form${randomUUID().replace(/-/g, '').slice(0, 16)}`;

const listen = (deps: MetaLeadAdsControllerDeps): Promise<{ server: Server; baseUrl: string }> =>
  new Promise((resolve) => {
    const app = express();
    app.use(express.json());
    app.use('/api/meta', createMetaLeadAdsRouter(deps));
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

const sign = (id: string, role: string): string => {
  const secret = process.env.JWT_SECRET;
  assert.ok(secret, 'JWT_SECRET is required for auth tests');
  return jwt.sign({ id, role }, secret, { expiresIn: '1h' });
};

const request = async (
  baseUrl: string,
  path: string,
  options: { method?: string; token?: string } = {}
): Promise<{ status: number; body: any; text: string }> => {
  const headers: Record<string, string> = {};
  if (options.token) headers.authorization = `Bearer ${options.token}`;
  const response = await fetch(`${baseUrl}${path}`, {
    method: options.method || 'GET',
    headers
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

const assertNoSecrets = (text: string): void => {
  assert.equal(text.includes(TEST_TOKEN), false);
  assert.equal(text.includes('access_token'), false);
  assert.equal(text.includes('pageAccessToken'), false);
  assert.equal(text.includes('META_PAGE_ACCESS_TOKEN'), false);
  assert.equal(text.includes('META_SYSTEM_USER_ACCESS_TOKEN'), false);
  assert.equal(text.includes('systemUserAccessToken'), false);
  for (const key of ['META_PAGE_ACCESS_TOKEN', 'META_SYSTEM_USER_ACCESS_TOKEN']) {
    const configuredToken = String(process.env[key] || '').trim();
    if (configuredToken) assert.equal(text.includes(configuredToken), false);
  }
};

describe('Meta Lead Ads API routes', () => {
  const previousToken = process.env.META_PAGE_ACCESS_TOKEN;
  const previousPageId = process.env.META_PAGE_ID;
  let ids: TestAuthUsers;

  before(async () => {
    process.env.META_PAGE_ACCESS_TOKEN = TEST_TOKEN;
    process.env.META_PAGE_ID = 'page-step3';
    ids = await seedTestAuthUsers();

    const now = new Date();
    for (let index = 1; index <= 3; index += 1) {
      await MetaLeadAd.create({
        id: randomUUID(),
        metaLeadId: `${FORM_ID}-lead-${index}`,
        pageId: 'page-step3',
        formId: FORM_ID,
        formName: 'Step 3 Form',
        fullName: `Stored Lead ${index}`,
        phoneNumber: `900000000${index}`,
        email: `stored${index}@example.com`,
        fieldData: [{ name: 'custom_question', values: ['yes'] }],
        createdTime: new Date(now.getTime() - index * 1000),
        adId: 'ad-1',
        adName: 'Ad',
        campaignId: 'camp-1',
        campaignName: 'Campaign',
        adsetId: 'set-1',
        rawResponse: { id: `${FORM_ID}-lead-${index}`, secretNote: 'raw' }
      });
    }
  });

  after(async () => {
    await MetaLeadAd.destroy({ where: { formId: FORM_ID } });
    await removeTestAuthUsers(ids);
    if (previousToken === undefined) delete process.env.META_PAGE_ACCESS_TOKEN;
    else process.env.META_PAGE_ACCESS_TOKEN = previousToken;
    if (previousPageId === undefined) delete process.env.META_PAGE_ID;
    else process.env.META_PAGE_ID = previousPageId;
    await sequelize.close();
  });

  it('rejects unauthenticated and unauthorized callers before sync runs', async () => {
    let syncCalls = 0;
    const { server, baseUrl } = await listen({
      listForms: async () => [{ id: 'form-1', name: 'Form', status: 'ACTIVE' }],
      syncLeads: async () => {
        syncCalls += 1;
        return { fetched: 1, inserted: 1, updated: 0, unchanged: 0, failed: 0 };
      }
    });

    try {
      const missing = await request(baseUrl, '/api/meta/sync-leads', { method: 'POST' });
      assert.equal(missing.status, 401);
      assert.equal(missing.body?.success, false);

      const invalid = await request(baseUrl, '/api/meta/sync-leads', {
        method: 'POST',
        token: 'not-a-valid-token'
      });
      assert.equal(invalid.status, 401);

      const dealer = await request(baseUrl, '/api/meta/sync-leads', {
        method: 'POST',
        token: sign(ids.dealerId, 'dealer')
      });
      assert.equal(dealer.status, 403);
      assert.equal(dealer.body?.error?.code, 'AUTH_004');

      const agent = await request(baseUrl, '/api/meta/lead-forms', {
        token: sign(ids.agentId, 'agent')
      });
      assert.equal(agent.status, 403);

      assert.equal(syncCalls, 0);
      assertNoSecrets(missing.text + invalid.text + dealer.text + agent.text);
    } finally {
      await closeServer(server);
    }
  });

  it('lists lead forms for HR and admin without returning tokens', async () => {
    const { server, baseUrl } = await listen({
      listForms: async () => [
        {
          id: 'form-1',
          name: 'Rooftop',
          status: 'ACTIVE',
          leads: { data: [{ id: 'lead-hidden', field_data: [{ name: 'email', values: ['hidden@example.com'] }] }] }
        }
      ]
    });

    try {
      const hr = await request(baseUrl, '/api/meta/lead-forms', {
        token: sign(ids.hrId, 'hr')
      });
      assert.equal(hr.status, 200);
      assert.equal(hr.body.success, true);
      assert.deepEqual(hr.body.data.forms, [{ id: 'form-1', name: 'Rooftop', status: 'ACTIVE' }]);
      assert.equal(hr.text.includes('hidden@example.com'), false);
      assertNoSecrets(hr.text);

      const admin = await request(baseUrl, '/api/meta/lead-forms', {
        token: sign(ids.adminId, 'admin')
      });
      assert.equal(admin.status, 200);
      assert.equal(admin.body.data.forms[0].id, 'form-1');
      assertNoSecrets(admin.text);
    } finally {
      await closeServer(server);
    }
  });

  it('paginates locally stored leads and validates inputs', async () => {
    const { server, baseUrl } = await listen({});
    const token = sign(ids.adminId, 'admin');

    try {
      const pageOne = await request(
        baseUrl,
        `/api/meta/lead-forms/${FORM_ID}/leads?page=1&limit=2`,
        { token }
      );
      assert.equal(pageOne.status, 200);
      assert.equal(pageOne.body.data.leads.length, 2);
      assert.equal(pageOne.body.data.pagination.total, 3);
      assert.equal(pageOne.body.data.pagination.page, 1);
      assert.equal(pageOne.body.data.pagination.limit, 2);
      assert.equal(pageOne.body.data.pagination.totalPages, 2);
      assert.equal('rawResponse' in pageOne.body.data.leads[0], false);
      assertNoSecrets(pageOne.text);

      const pageTwo = await request(
        baseUrl,
        `/api/meta/lead-forms/${FORM_ID}/leads?page=2&limit=2`,
        { token }
      );
      assert.equal(pageTwo.status, 200);
      assert.equal(pageTwo.body.data.leads.length, 1);
      assert.notEqual(pageTwo.body.data.leads[0].metaLeadId, pageOne.body.data.leads[0].metaLeadId);

      const invalidPage = await request(
        baseUrl,
        `/api/meta/lead-forms/${FORM_ID}/leads?page=0&limit=2`,
        { token }
      );
      assert.equal(invalidPage.status, 400);
      assert.equal(invalidPage.body.error.code, 'VAL_001');

      const invalidLimit = await request(
        baseUrl,
        `/api/meta/lead-forms/${FORM_ID}/leads?page=1&limit=500`,
        { token }
      );
      assert.equal(invalidLimit.status, 400);

      const invalidForm = await request(baseUrl, '/api/meta/lead-forms/bad$id/leads', { token });
      assert.equal(invalidForm.status, 400);
      assert.equal(invalidForm.body.error.message, 'formId is invalid');

      assert.equal(typeof pageOne.body.data.revision, 'string');
      assert.equal(pageOne.body.data.unchanged, false);
      const revision = pageOne.body.data.revision as string;
      const checkedAt = pageOne.body.data.checkedAt as string;

      const unchanged = await request(
        baseUrl,
        `/api/meta/lead-forms/${FORM_ID}/leads?page=1&limit=2&revision=${encodeURIComponent(revision)}`,
        { token }
      );
      assert.equal(unchanged.status, 200);
      assert.equal(unchanged.body.data.unchanged, true);
      assert.equal(unchanged.body.data.leads.length, 0);
      assert.equal(unchanged.body.data.revision, revision);
      assert.equal(unchanged.body.data.pagination.total, 3);

      const invalidRevision = await request(
        baseUrl,
        `/api/meta/lead-forms/${FORM_ID}/leads?revision=bad$id`,
        { token }
      );
      assert.equal(invalidRevision.status, 400);

      const addedId = `${FORM_ID}-lead-new`;
      await MetaLeadAd.create({
        id: randomUUID(),
        metaLeadId: addedId,
        pageId: 'page-step3',
        formId: FORM_ID,
        formName: 'Step 3 Form',
        fullName: 'Stored Lead New',
        phoneNumber: '9000000009',
        email: 'stored-new@example.com',
        fieldData: [{ name: 'custom_question', values: ['yes'] }],
        createdTime: new Date(),
        adId: 'ad-1',
        adName: 'Ad',
        campaignId: 'camp-1',
        campaignName: 'Campaign',
        adsetId: 'set-1'
      });

      try {
        const delta = await request(
          baseUrl,
          `/api/meta/lead-forms/${FORM_ID}/leads?page=1&limit=2&revision=${encodeURIComponent(revision)}&since=${encodeURIComponent(checkedAt)}`,
          { token }
        );
        assert.equal(delta.status, 200);
        assert.equal(delta.body.data.unchanged, false);
        assert.equal(delta.body.data.delta, true);
        assert.equal(delta.body.data.pagination.total, 4);
        assert.equal(delta.body.data.leads.some((lead: { metaLeadId: string }) => lead.metaLeadId === addedId), true);
        assert.notEqual(delta.body.data.revision, revision);
      } finally {
        await MetaLeadAd.destroy({ where: { metaLeadId: addedId } });
      }
    } finally {
      await closeServer(server);
    }
  });

  it('rejects a concurrent sync while another sync is running', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let started = 0;
    const { server, baseUrl } = await listen({
      syncLeads: async () => {
        started += 1;
        await gate;
        return { fetched: 0, inserted: 0, updated: 0, unchanged: 0, failed: 0 };
      }
    });
    const token = sign(ids.adminId, 'admin');

    try {
      const firstPromise = request(baseUrl, '/api/meta/sync-leads', { method: 'POST', token });
      const startedAt = Date.now();
      while (started === 0 && Date.now() - startedAt < 2000) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      const second = await request(baseUrl, '/api/meta/sync-leads', { method: 'POST', token });
      assert.equal(second.status, 409);
      assert.equal(second.body?.error?.code, 'META_005');
      release();
      const first = await firstPromise;
      assert.equal(first.status, 200);
      assert.equal(started, 1);
    } finally {
      release();
      await closeServer(server);
    }
  });

  it('returns sync counts and maps upstream errors without leaking details', async () => {
    const { server, baseUrl } = await listen({
      syncLeads: async () => ({ fetched: 4, inserted: 2, updated: 1, unchanged: 3, failed: 1 })
    });
    const token = sign(ids.hrId, 'hr');

    try {
      const ok = await request(baseUrl, '/api/meta/sync-leads', { method: 'POST', token });
      assert.equal(ok.status, 200);
      assert.deepEqual(ok.body.data, { fetched: 4, inserted: 2, updated: 1, unchanged: 3, failed: 1 });
      assertNoSecrets(ok.text);
    } finally {
      await closeServer(server);
    }

    const failing = await listen({
      syncLeads: async () => {
        throw new MetaGraphApiError({
          message: 'Graph exploded with access_token=secret-value',
          kind: 'graph_error',
          status: 500
        });
      },
      listForms: async () => {
        throw new MetaGraphApiError({
          message: 'token expired for page',
          kind: 'expired_token'
        });
      },
      getPageIdentity: async () => ({
        id: 'page-1',
        name: 'Chairbord Solar'
      })
    });

    try {
      const failed = await request(failing.baseUrl, '/api/meta/sync-leads', {
        method: 'POST',
        token
      });
      assert.equal(failed.status, 502);
      assert.equal(failed.body.error.code, 'META_001');
      assert.equal(failed.body.error.message, 'Meta Lead Ads request failed');
      assert.equal(failed.text.includes('Graph exploded'), false);
      assert.equal(failed.text.includes('secret-value'), false);
      assertNoSecrets(failed.text);

      const formsFailed = await request(failing.baseUrl, '/api/meta/lead-forms', { token });
      assert.equal(formsFailed.status, 502);
      assert.equal(formsFailed.body.error.message, 'Meta page authentication failed');
      assert.equal(formsFailed.text.includes('token expired for page'), false);

      const pageAuth = await request(failing.baseUrl, '/api/meta/page-auth', { token });
      assert.equal(pageAuth.status, 200);
      assert.equal(pageAuth.body.data.authenticated, true);
      assert.equal(pageAuth.body.data.pageName, 'Chairbord Solar');
      assertNoSecrets(pageAuth.text);
    } finally {
      await closeServer(failing.server);
    }
  });

  it('maps system user token failures to distinct codes and reports the token source', async () => {
    const previousSystemToken = process.env.META_SYSTEM_USER_ACCESS_TOKEN;
    process.env.META_SYSTEM_USER_ACCESS_TOKEN = 'test-system-user-token-should-never-leak';
    const token = sign(ids.adminId, 'admin');
    const cases: Array<[MetaGraphApiError['kind'], string]> = [
      ['page_not_accessible', 'META_006'],
      ['wrong_token_type', 'META_007'],
      ['missing_lead_task', 'META_003'],
      ['expired_token', 'META_002']
    ];

    try {
      for (const [kind, code] of cases) {
        const { server, baseUrl } = await listen({
          listForms: async () => {
            throw new MetaGraphApiError({ message: `failure ${kind}`, kind, code: 190 });
          },
          getPageIdentity: async () => {
            throw new MetaGraphApiError({ message: `failure ${kind}`, kind, code: 190 });
          }
        });
        try {
          const forms = await request(baseUrl, '/api/meta/lead-forms', { token });
          assert.equal(forms.status, 502);
          assert.equal(forms.body.error.code, code);
          assert.equal(forms.text.includes(`failure ${kind}`), false);
          assertNoSecrets(forms.text);

          const pageAuth = await request(baseUrl, '/api/meta/page-auth', { token });
          assert.equal(pageAuth.status, 200);
          assert.equal(pageAuth.body.data.authenticated, false);
          assert.equal(pageAuth.body.data.reason, kind);
          assert.equal(pageAuth.body.data.tokenSource, 'system_user');
          assertNoSecrets(pageAuth.text);
        } finally {
          await closeServer(server);
        }
      }
    } finally {
      if (previousSystemToken === undefined) delete process.env.META_SYSTEM_USER_ACCESS_TOKEN;
      else process.env.META_SYSTEM_USER_ACCESS_TOKEN = previousSystemToken;
    }
  });
});
