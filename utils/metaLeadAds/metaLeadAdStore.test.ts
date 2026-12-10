import assert from 'node:assert/strict';
import { randomUUID } from 'crypto';
import { after, describe, it } from 'node:test';
import sequelize from '../../config/database';
import MetaLeadAd from '../../models/MetaLeadAd';
import { mapMetaLead } from './mapLead';
import { sequelizeMetaLeadAdStore } from './syncLeads';

const TEST_LEAD_ID = `step2-test-${randomUUID()}`;

describe('Meta Lead Ads database upsert', () => {
  after(async () => {
    try {
      await MetaLeadAd.destroy({ where: { metaLeadId: TEST_LEAD_ID } });
    } catch {
      // Table cleanup is best-effort when the database is unavailable.
    }
    await sequelize.close();
  });

  it('inserts a lead and updates the same metaLeadId without creating a duplicate', async () => {
    await sequelize.authenticate();
    await sequelize.query(`
      CREATE TABLE IF NOT EXISTS meta_lead_ads (
        id UUID PRIMARY KEY,
        meta_lead_id VARCHAR(128) NOT NULL,
        page_id VARCHAR(128) NULL,
        form_id VARCHAR(128) NULL,
        form_name VARCHAR(255) NULL,
        full_name VARCHAR(255) NULL,
        phone_number VARCHAR(64) NULL,
        email VARCHAR(255) NULL,
        field_data JSONB NULL,
        created_time TIMESTAMPTZ NULL,
        ad_id VARCHAR(128) NULL,
        ad_name VARCHAR(255) NULL,
        campaign_id VARCHAR(128) NULL,
        campaign_name VARCHAR(255) NULL,
        adset_id VARCHAR(128) NULL,
        raw_response JSONB NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await sequelize.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_meta_lead_ads_meta_lead_id
        ON meta_lead_ads (meta_lead_id);
    `);

    const first = mapMetaLead(
      {
        id: TEST_LEAD_ID,
        form_id: 'form-db',
        field_data: [
          { name: 'full_name', values: ['Test Person'] },
          { name: 'email', values: ['first@example.com'] },
          { name: 'custom_question', values: ['yes'] }
        ]
      },
      { pageId: 'page-db', formId: 'form-db', formName: 'DB Form' }
    );
    assert.ok(first);

    const inserted = await sequelizeMetaLeadAdStore.upsert(first!);
    assert.equal(inserted, 'inserted');

    const second = mapMetaLead(
      {
        id: TEST_LEAD_ID,
        form_id: 'form-db',
        field_data: [
          { name: 'full_name', values: ['Test Person'] },
          { name: 'email', values: ['second@example.com'] },
          { name: 'custom_question', values: ['no'] }
        ]
      },
      { pageId: 'page-db', formId: 'form-db', formName: 'DB Form' }
    );
    assert.ok(second);

    const updated = await sequelizeMetaLeadAdStore.upsert(second!);
    assert.equal(updated, 'updated');

    const rows = await MetaLeadAd.findAll({ where: { metaLeadId: TEST_LEAD_ID } });
    assert.equal(rows.length, 1);
    assert.equal(rows[0].email, 'second@example.com');
    assert.equal(rows[0].fullName, 'Test Person');
    assert.deepEqual(rows[0].fieldData, second!.fieldData);

    await assert.rejects(() =>
      MetaLeadAd.create({
        id: randomUUID(),
        metaLeadId: TEST_LEAD_ID,
        email: null
      })
    );

    const afterDuplicate = await MetaLeadAd.count({ where: { metaLeadId: TEST_LEAD_ID } });
    assert.equal(afterDuplicate, 1);
  });
});
