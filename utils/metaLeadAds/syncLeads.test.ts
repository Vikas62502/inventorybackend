import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { MappedMetaLead } from './mapLead';
import { syncMetaLeadAds, type MetaLeadAdStore } from './syncLeads';
import { getLeadFormsWithLeads } from './graphClient';

const testConfig = () => ({
  pageId: 'page-1',
  pageAccessToken: 'test-page-token',
  apiVersion: 'v27.0',
  timeoutMs: 5000,
  configured: true
});

const createMemoryStore = () => {
  const rows = new Map<string, MappedMetaLead>();
  const store: MetaLeadAdStore = {
    async upsert(record) {
      const previous = rows.get(record.metaLeadId);
      if (previous && JSON.stringify(previous) === JSON.stringify(record)) return 'unchanged';
      rows.set(record.metaLeadId, record);
      return previous ? 'updated' : 'inserted';
    }
  };
  return { rows, store };
};

describe('Meta Lead Ads sync', () => {
  it('upserts by metaLeadId and does not create duplicates on repeat sync', async () => {
    const memory = createMemoryStore();
    const fetchForms = async () => [
      {
        id: 'form-1',
        name: 'Form One',
        status: 'ACTIVE',
        leadsList: [
          {
            id: 'lead-1',
            form_id: 'form-1',
            field_data: [{ name: 'email', values: ['one@example.com'] }]
          }
        ]
      }
    ];

    const first = await syncMetaLeadAds({
      store: memory.store,
      graph: { config: testConfig() },
      fetchForms: fetchForms as any
    });
    const second = await syncMetaLeadAds({
      store: memory.store,
      graph: { config: testConfig() },
      fetchForms: fetchForms as any
    });

    assert.equal(first.fetched, 1);
    assert.equal(first.inserted, 1);
    assert.equal(first.updated, 0);
    assert.equal(second.inserted, 0);
    assert.equal(second.updated, 0);
    assert.equal(second.unchanged, 1);
    assert.equal(memory.rows.size, 1);
  });

  it('continues when one form fails nested lead pagination', async () => {
    const memory = createMemoryStore();
    const result = await syncMetaLeadAds({
      store: memory.store,
      graph: { config: testConfig() },
      fetchForms: (async () => [
        {
          id: 'form-bad',
          name: 'Broken',
          status: 'ACTIVE',
          leadsList: [],
          leadsError: 'nested_leads_failed'
        },
        {
          id: 'form-ok',
          name: 'Good',
          status: 'ACTIVE',
          leadsList: [{ id: 'lead-ok', field_data: [] }]
        }
      ]) as any
    });

    assert.equal(result.failed, 1);
    assert.equal(result.inserted, 1);
    assert.equal(memory.rows.has('lead-ok'), true);
  });

  it('counts failed upserts without stopping later leads', async () => {
    const memory = createMemoryStore();
    const store: MetaLeadAdStore = {
      async upsert(record) {
        if (record.metaLeadId === 'lead-bad') throw new Error('write failed');
        return memory.store.upsert(record);
      }
    };
    const result = await syncMetaLeadAds({
      store,
      graph: { config: testConfig() },
      fetchForms: (async () => [
        {
          id: 'form-1',
          status: 'ACTIVE',
          leadsList: [{ id: 'lead-bad' }, { id: 'lead-good' }]
        }
      ]) as any
    });
    assert.equal(result.failed, 1);
    assert.equal(result.inserted, 1);
    assert.equal(memory.rows.has('lead-good'), true);
  });

  it('paginates forms and nested leads', async () => {
    const fetchImpl = (async (url: string) => {
      const href = String(url);
      if (href.includes('/form-1/leads') && href.includes('after=nested2')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ data: [{ id: 'lead-2', field_data: [] }] })
        } as Response;
      }
      if (href.includes('after=form2')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: [
              {
                id: 'form-2',
                name: 'Second',
                status: 'ACTIVE',
                leads: { data: [{ id: 'lead-3', field_data: [] }] }
              }
            ]
          })
        } as Response;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          data: [
            {
              id: 'form-1',
              name: 'First',
              status: 'ACTIVE',
              leads: {
                data: [{ id: 'lead-1', field_data: [] }],
                paging: { next: 'https://graph.facebook.com/v27.0/form-1/leads?after=nested2' }
              }
            }
          ],
          paging: {
            next: 'https://graph.facebook.com/v27.0/page-1/leadgen_forms?after=form2'
          }
        })
      } as Response;
    }) as typeof fetch;

    const forms = await getLeadFormsWithLeads({ config: testConfig(), fetchImpl });
    assert.deepEqual(
      forms.map((form) => form.id),
      ['form-1', 'form-2']
    );
    assert.deepEqual(
      forms[0].leadsList.map((lead) => lead.id),
      ['lead-1', 'lead-2']
    );
    assert.deepEqual(
      forms[1].leadsList.map((lead) => lead.id),
      ['lead-3']
    );

    const memory = createMemoryStore();
    const result = await syncMetaLeadAds({
      store: memory.store,
      graph: { config: testConfig(), fetchImpl },
      fetchForms: getLeadFormsWithLeads
    });
    assert.equal(result.fetched, 3);
    assert.equal(result.inserted, 3);
    assert.equal(memory.rows.size, 3);
  });

  it('continues other forms when nested pagination fails for one form', async () => {
    const fetchImpl = (async (url: string) => {
      const href = String(url);
      if (href.includes('after=broken')) {
        return {
          ok: false,
          status: 500,
          json: async () => ({ error: { message: 'temporary failure', code: 1 } })
        } as Response;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          data: [
            {
              id: 'form-bad',
              name: 'Broken',
              status: 'ACTIVE',
              leads: {
                data: [{ id: 'lead-partial', field_data: [] }],
                paging: { next: 'https://graph.facebook.com/v27.0/form-bad/leads?after=broken' }
              }
            },
            {
              id: 'form-ok',
              name: 'Good',
              status: 'ACTIVE',
              leads: { data: [{ id: 'lead-ok', field_data: [] }] }
            }
          ]
        })
      } as Response;
    }) as typeof fetch;

    const memory = createMemoryStore();
    const result = await syncMetaLeadAds({
      store: memory.store,
      graph: { config: testConfig(), fetchImpl },
      fetchForms: getLeadFormsWithLeads
    });

    assert.equal(result.failed, 1);
    assert.equal(memory.rows.has('lead-ok'), true);
    assert.equal(memory.rows.has('lead-partial'), true);
  });
});
