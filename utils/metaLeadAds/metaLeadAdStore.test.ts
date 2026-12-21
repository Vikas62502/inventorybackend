import assert from 'node:assert/strict';
import { randomUUID } from 'crypto';
import { after, describe, it } from 'node:test';
import sequelize from '../../config/database';
import MetaLeadAd from '../../models/MetaLeadAd';
import { prepareTestDatabase } from '../../tests/testDatabase';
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
    await prepareTestDatabase();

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

    const updatedAt = rows[0].updatedAt.getTime();
    const unchanged = await sequelizeMetaLeadAdStore.upsert(second!);
    assert.equal(unchanged, 'unchanged');
    const afterRepeat = await MetaLeadAd.findOne({ where: { metaLeadId: TEST_LEAD_ID } });
    assert.equal(afterRepeat?.updatedAt.getTime(), updatedAt);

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
