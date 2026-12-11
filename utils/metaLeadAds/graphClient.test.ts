import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import logger from '../../config/logger';
import { buildMetaGraphUrl, getMetaLeadAdsConfig } from '../../config/metaLeadAds';
import {
  clearMetaPageTokenCache,
  getLeadById,
  getLeadForms,
  getLeadFormsWithLeads,
  getLeadsByFormId,
  getPageIdentity,
  MetaGraphApiError
} from './graphClient';

const testConfig = () => ({
  pageId: '746323555225969',
  pageAccessToken: 'test-page-token',
  apiVersion: 'v27.0',
  timeoutMs: 5000,
  configured: true
});

describe('Meta Lead Ads Graph API client', () => {
  const previous = {
    META_PAGE_ID: process.env.META_PAGE_ID,
    META_PAGE_ACCESS_TOKEN: process.env.META_PAGE_ACCESS_TOKEN,
    META_API_VERSION: process.env.META_API_VERSION,
    META_GRAPH_API_VERSION: process.env.META_GRAPH_API_VERSION
  };

  beforeEach(() => {
    process.env.META_PAGE_ID = '746323555225969';
    process.env.META_PAGE_ACCESS_TOKEN = 'test-page-token';
    process.env.META_API_VERSION = 'v27.0';
  });

  afterEach(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it('reads page config and builds a v27.0 Graph URL', () => {
    const config = getMetaLeadAdsConfig();
    assert.equal(config.configured, true);
    assert.equal(config.apiVersion, 'v27.0');
    assert.equal(
      buildMetaGraphUrl(`${config.pageId}/leadgen_forms`, config),
      'https://graph.facebook.com/v27.0/746323555225969/leadgen_forms'
    );
  });

  it('falls back to META_GRAPH_API_VERSION when META_API_VERSION is unset', () => {
    delete process.env.META_API_VERSION;
    process.env.META_GRAPH_API_VERSION = 'v27.0';
    assert.equal(getMetaLeadAdsConfig().apiVersion, 'v27.0');
  });

  it('reports missing page token as not configured', async () => {
    await assert.rejects(
      () => getLeadForms({ config: { ...testConfig(), pageAccessToken: null, configured: false } }),
      (error: unknown) => error instanceof MetaGraphApiError && error.kind === 'not_configured'
    );
  });

  it('fetches page identity without exposing the token in the result', async () => {
    const fetchImpl = (async (url: string) => {
      assert.equal(String(url).includes('/v27.0/746323555225969'), true);
      assert.equal(String(url).includes('access_token=test-page-token'), true);
      return {
        ok: true,
        status: 200,
        json: async () => ({ id: '746323555225969', name: 'Chairbord Solar' })
      } as Response;
    }) as typeof fetch;

    const page = await getPageIdentity({ config: testConfig(), fetchImpl });
    assert.equal(page.id, '746323555225969');
    assert.equal(JSON.stringify(page).includes('test-page-token'), false);
  });

  it('follows paging.next when listing lead forms', async () => {
    const calls: string[] = [];
    const fetchImpl = (async (url: string) => {
      calls.push(String(url));
      if (String(url).includes('after=cursor2')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ data: [{ id: 'form-2', name: 'Second', status: 'ACTIVE' }] })
        } as Response;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          data: [{ id: 'form-1', name: 'First', status: 'ACTIVE' }],
          paging: {
            next: 'https://graph.facebook.com/v27.0/746323555225969/leadgen_forms?after=cursor2'
          }
        })
      } as Response;
    }) as typeof fetch;

    const forms = await getLeadForms({ config: testConfig(), fetchImpl });
    assert.deepEqual(forms.map((form) => form.id), ['form-1', 'form-2']);
    assert.equal(calls.length, 2);
  });

  it('fetches leads for a form and follows pagination', async () => {
    const fetchImpl = (async (url: string) => {
      if (String(url).includes('after=lead-cursor')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: [{ id: 'lead-2', created_time: '2026-12-10T00:00:00+0000', field_data: [] }]
          })
        } as Response;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          data: [{ id: 'lead-1', form_id: 'form-1', field_data: [{ name: 'email', values: ['a@example.com'] }] }],
          paging: { next: 'https://graph.facebook.com/v27.0/form-1/leads?after=lead-cursor' }
        })
      } as Response;
    }) as typeof fetch;

    const leads = await getLeadsByFormId('form-1', { config: testConfig(), fetchImpl });
    assert.deepEqual(leads.map((lead) => lead.id), ['lead-1', 'lead-2']);
  });

  it('fetches a single lead by id', async () => {
    const fetchImpl = (async (url: string) => {
      assert.equal(String(url).includes('/v27.0/9000000000001?'), true);
      return {
        ok: true,
        status: 200,
        json: async () => ({ id: '9000000000001', form_id: 'form-1' })
      } as Response;
    }) as typeof fetch;

    const lead = await getLeadById('9000000000001', { config: testConfig(), fetchImpl });
    assert.equal(lead.id, '9000000000001');
  });

  it('refuses malformed lead ids before any Graph request', async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      return { ok: true, status: 200, json: async () => ({}) } as Response;
    }) as typeof fetch;

    for (const bad of ['lead-9', '123/leads', '../me', '1?fields=x', '1'.repeat(33)]) {
      await assert.rejects(
        () => getLeadById(bad, { config: testConfig(), fetchImpl }),
        (error: unknown) => error instanceof MetaGraphApiError && error.kind === 'graph_error'
      );
    }
    assert.equal(calls, 0);
  });

  it('classifies expired tokens and rate limits', async () => {
    const expiredFetch = (async () => ({
      ok: false,
      status: 401,
      json: async () => ({ error: { message: 'Session has expired', code: 190 } })
    })) as unknown as typeof fetch;

    await assert.rejects(
      () => getLeadForms({ config: testConfig(), fetchImpl: expiredFetch }),
      (error: unknown) => error instanceof MetaGraphApiError && error.kind === 'expired_token'
    );

    const rateFetch = (async () => ({
      ok: false,
      status: 429,
      json: async () => ({ error: { message: 'Too many calls', code: 4 } })
    })) as unknown as typeof fetch;

    await assert.rejects(
      () => getLeadsByFormId('form-1', { config: testConfig(), fetchImpl: rateFetch }),
      (error: unknown) =>
        error instanceof MetaGraphApiError && error.kind === 'rate_limit' && error.retryable
    );
  });
});

const PAGE_ID = '746323555225969';
const SYSTEM_TOKEN = 'EAAsystemUserTokenValue1234567890';
const DERIVED_PAGE_TOKEN = 'EAAderivedPageTokenValue1234567890';

const systemUserConfig = () => ({
  pageId: PAGE_ID,
  pageAccessToken: null,
  systemUserAccessToken: SYSTEM_TOKEN,
  tokenSource: 'system_user' as const,
  apiVersion: 'v27.0',
  timeoutMs: 5000,
  configured: true
});

const jsonResponse = (status: number, body: unknown): Response =>
  ({ ok: status >= 200 && status < 300, status, json: async () => body }) as Response;

const accountsBody = (overrides: Record<string, unknown> = {}) => ({
  data: [
    { id: '111', name: 'Other Page', access_token: 'EAAotherPageToken1234567890', tasks: ['MANAGE_LEADS'] },
    {
      id: PAGE_ID,
      name: 'Chairbord Solar',
      access_token: DERIVED_PAGE_TOKEN,
      tasks: ['MANAGE', 'ADVERTISE', 'MANAGE_LEADS'],
      ...overrides
    }
  ]
});

const tokenOf = (url: string): string | null => new URL(url).searchParams.get('access_token');

const captureWarnings = (): { lines: string[]; restore: () => void } => {
  const lines: string[] = [];
  const original = logger.warn;
  (logger as any).warn = (message: string, meta?: unknown) => {
    lines.push(`${message} ${JSON.stringify(meta ?? {})}`);
    return logger;
  };
  return { lines, restore: () => ((logger as any).warn = original) };
};

describe('Meta Lead Ads system user token flow', () => {
  const previous = {
    META_PAGE_ID: process.env.META_PAGE_ID,
    META_PAGE_ACCESS_TOKEN: process.env.META_PAGE_ACCESS_TOKEN,
    META_SYSTEM_USER_ACCESS_TOKEN: process.env.META_SYSTEM_USER_ACCESS_TOKEN
  };

  beforeEach(() => {
    clearMetaPageTokenCache();
  });

  afterEach(() => {
    clearMetaPageTokenCache();
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it('prefers META_SYSTEM_USER_ACCESS_TOKEN over META_PAGE_ACCESS_TOKEN', () => {
    process.env.META_PAGE_ID = PAGE_ID;
    process.env.META_PAGE_ACCESS_TOKEN = 'legacy-page-token';
    process.env.META_SYSTEM_USER_ACCESS_TOKEN = SYSTEM_TOKEN;
    const config = getMetaLeadAdsConfig();
    assert.equal(config.tokenSource, 'system_user');
    assert.equal(config.configured, true);

    delete process.env.META_SYSTEM_USER_ACCESS_TOKEN;
    assert.equal(getMetaLeadAdsConfig().tokenSource, 'page');

    delete process.env.META_PAGE_ACCESS_TOKEN;
    const empty = getMetaLeadAdsConfig();
    assert.equal(empty.tokenSource, null);
    assert.equal(empty.configured, false);
  });

  it('resolves the Page token from /me/accounts and uses it for forms and paging', async () => {
    const calls: string[] = [];
    const fetchImpl = (async (url: string) => {
      calls.push(String(url));
      const parsed = new URL(String(url));
      if (parsed.pathname.endsWith('/me/accounts')) {
        assert.equal(tokenOf(String(url)), SYSTEM_TOKEN);
        assert.equal(parsed.searchParams.get('fields'), 'id,name,access_token,tasks');
        return jsonResponse(200, accountsBody());
      }
      assert.equal(tokenOf(String(url)), DERIVED_PAGE_TOKEN);
      if (parsed.pathname.endsWith(`/${PAGE_ID}`)) {
        return jsonResponse(200, { id: PAGE_ID, name: 'Chairbord Solar' });
      }
      if (parsed.searchParams.get('after') === 'cursor2') {
        return jsonResponse(200, { data: [{ id: 'form-2', status: 'ACTIVE' }] });
      }
      return jsonResponse(200, {
        data: [{ id: 'form-1', status: 'ACTIVE' }],
        paging: { next: `https://graph.facebook.com/v27.0/${PAGE_ID}/leadgen_forms?after=cursor2` }
      });
    }) as typeof fetch;

    const forms = await getLeadForms({ config: systemUserConfig(), fetchImpl });
    assert.deepEqual(forms.map((form) => form.id), ['form-1', 'form-2']);
    assert.equal(calls.filter((url) => url.includes('/me/accounts')).length, 1);
    assert.equal(calls.some((url) => url.includes('/leadgen_forms') && tokenOf(url) === SYSTEM_TOKEN), false);

    const page = await getPageIdentity({ config: systemUserConfig(), fetchImpl });
    assert.equal(page.id, PAGE_ID);
    assert.equal(JSON.stringify(page).includes(DERIVED_PAGE_TOKEN), false);
    assert.equal(calls.filter((url) => url.includes('/me/accounts')).length, 1, 'page token is cached');
  });

  it('follows /me/accounts paging to find the configured page', async () => {
    const fetchImpl = (async (url: string) => {
      const parsed = new URL(String(url));
      if (parsed.pathname.endsWith('/me/accounts')) {
        if (parsed.searchParams.get('after') === 'acct2') return jsonResponse(200, accountsBody());
        return jsonResponse(200, {
          data: [{ id: '999', access_token: 'EAAfirstPageToken1234567890', tasks: ['MANAGE_LEADS'] }],
          paging: { next: 'https://graph.facebook.com/v27.0/me/accounts?after=acct2' }
        });
      }
      assert.equal(tokenOf(String(url)), DERIVED_PAGE_TOKEN);
      return jsonResponse(200, { id: PAGE_ID, name: 'Chairbord Solar' });
    }) as typeof fetch;

    const page = await getPageIdentity({ config: systemUserConfig(), fetchImpl });
    assert.equal(page.id, PAGE_ID);
  });

  it('uses the derived Page token for nested leads and per-form lead requests', async () => {
    const fetchImpl = (async (url: string) => {
      const parsed = new URL(String(url));
      if (parsed.pathname.endsWith('/me/accounts')) return jsonResponse(200, accountsBody());
      assert.equal(tokenOf(String(url)), DERIVED_PAGE_TOKEN);
      if (parsed.pathname.endsWith('/form-2/leads')) {
        return jsonResponse(200, { data: [{ id: 'lead-b' }] });
      }
      return jsonResponse(200, {
        data: [
          { id: 'form-1', status: 'ACTIVE', leads: { data: [{ id: 'lead-a' }] } },
          { id: 'form-2', status: 'ACTIVE' }
        ]
      });
    }) as typeof fetch;

    const forms = await getLeadFormsWithLeads({ config: systemUserConfig(), fetchImpl });
    assert.deepEqual(
      forms.map((form) => [form.id, form.leadsList.map((lead) => lead.id), form.leadsError ?? null]),
      [
        ['form-1', ['lead-a'], null],
        ['form-2', ['lead-b'], null]
      ]
    );
  });

  it('reports page_not_accessible when the page is missing from /me/accounts', async () => {
    const fetchImpl = (async () =>
      jsonResponse(200, { data: [{ id: '111', access_token: 'EAAotherPageToken1234567890' }] })) as unknown as typeof fetch;

    await assert.rejects(
      () => getLeadForms({ config: systemUserConfig(), fetchImpl }),
      (error: unknown) => error instanceof MetaGraphApiError && error.kind === 'page_not_accessible'
    );
  });

  it('reports missing_lead_task when the page lacks MANAGE_LEADS', async () => {
    const fetchImpl = (async () =>
      jsonResponse(200, accountsBody({ tasks: ['ANALYZE'] }))) as unknown as typeof fetch;

    await assert.rejects(
      () => getLeadForms({ config: systemUserConfig(), fetchImpl }),
      (error: unknown) => error instanceof MetaGraphApiError && error.kind === 'missing_lead_task'
    );
  });

  it('re-resolves a cached Page token once after error 190', async () => {
    let accountsCalls = 0;
    let rotated = false;
    const fetchImpl = (async (url: string) => {
      const parsed = new URL(String(url));
      if (parsed.pathname.endsWith('/me/accounts')) {
        accountsCalls += 1;
        return jsonResponse(
          200,
          accountsBody({ access_token: rotated ? 'EAArotatedPageToken1234567890' : DERIVED_PAGE_TOKEN })
        );
      }
      if (tokenOf(String(url)) === DERIVED_PAGE_TOKEN && rotated) {
        return jsonResponse(400, { error: { message: 'Session has expired', code: 190, error_subcode: 463 } });
      }
      return jsonResponse(200, { id: PAGE_ID, name: 'Chairbord Solar' });
    }) as typeof fetch;

    await getPageIdentity({ config: systemUserConfig(), fetchImpl });
    assert.equal(accountsCalls, 1);

    rotated = true;
    const page = await getPageIdentity({ config: systemUserConfig(), fetchImpl });
    assert.equal(page.id, PAGE_ID);
    assert.equal(accountsCalls, 2);
  });

  it('classifies a non-Page token on a Page endpoint as wrong_token_type', async () => {
    const fetchImpl = (async () =>
      jsonResponse(400, {
        error: {
          message: '(#190) This method must be called with a Page Access Token',
          type: 'OAuthException',
          code: 190,
          fbtrace_id: 'trace-1'
        }
      })) as unknown as typeof fetch;

    await assert.rejects(
      () =>
        getLeadForms({
          config: { pageId: PAGE_ID, pageAccessToken: SYSTEM_TOKEN, apiVersion: 'v27.0', timeoutMs: 5000, configured: true },
          fetchImpl
        }),
      (error: unknown) =>
        error instanceof MetaGraphApiError &&
        error.kind === 'wrong_token_type' &&
        error.code === 190 &&
        error.graphType === 'OAuthException' &&
        error.fbtraceId === 'trace-1'
    );
  });

  it('logs Meta status, code, subcode and message without tokens', async () => {
    const capture = captureWarnings();
    const fetchImpl = (async (url: string) => {
      const parsed = new URL(String(url));
      if (parsed.pathname.endsWith('/me/accounts')) return jsonResponse(200, accountsBody());
      return jsonResponse(400, {
        error: {
          message: `Invalid OAuth access token ${DERIVED_PAGE_TOKEN} access_token=${SYSTEM_TOKEN}`,
          type: 'OAuthException',
          code: 100,
          error_subcode: 33,
          fbtrace_id: 'trace-2'
        }
      });
    }) as typeof fetch;

    try {
      await assert.rejects(() => getLeadForms({ config: systemUserConfig(), fetchImpl }));
    } finally {
      capture.restore();
    }

    const output = capture.lines.join('\n');
    assert.equal(output.includes('"status":400'), true);
    assert.equal(output.includes('"code":100'), true);
    assert.equal(output.includes('"subcode":33'), true);
    assert.equal(output.includes('"fbtraceId":"trace-2"'), true);
    assert.equal(output.includes('Invalid OAuth access token'), true);
    assert.equal(output.includes(DERIVED_PAGE_TOKEN), false);
    assert.equal(output.includes(SYSTEM_TOKEN), false);
  });
});
