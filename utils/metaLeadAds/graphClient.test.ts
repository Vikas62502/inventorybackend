import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { buildMetaGraphUrl, getMetaLeadAdsConfig } from '../../config/metaLeadAds';
import {
  getLeadById,
  getLeadForms,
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
      assert.equal(String(url).includes('/v27.0/lead-9'), true);
      return {
        ok: true,
        status: 200,
        json: async () => ({ id: 'lead-9', form_id: 'form-1' })
      } as Response;
    }) as typeof fetch;

    const lead = await getLeadById('lead-9', { config: testConfig(), fetchImpl });
    assert.equal(lead.id, 'lead-9');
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
