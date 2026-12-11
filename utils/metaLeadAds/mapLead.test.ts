import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { mapMetaLead } from './mapLead';

describe('Meta Lead Ads field mapping', () => {
  it('maps full_name, phone_number, email and keeps custom answers', () => {
    const mapped = mapMetaLead(
      {
        id: 'lead-1',
        created_time: '2026-12-10T10:00:00+0000',
        form_id: 'form-1',
        ad_id: 'ad-1',
        ad_name: 'Solar Ad',
        campaign_id: 'camp-1',
        campaign_name: 'Solar Campaign',
        adset_id: 'set-1',
        field_data: [
          { name: 'full_name', values: ['Ada Lovelace'] },
          { name: 'phone_number', values: ['9876543210'] },
          { name: 'email', values: ['ada@example.com'] },
          { name: 'when_are_you_planning_to_install_solar?', values: ['within_1_month'] }
        ]
      },
      { pageId: 'page-1', formId: 'form-1', formName: 'Rooftop Form' }
    );

    assert.ok(mapped);
    assert.equal(mapped!.fullName, 'Ada Lovelace');
    assert.equal(mapped!.phoneNumber, '9876543210');
    assert.equal(mapped!.email, 'ada@example.com');
    assert.equal(mapped!.formName, 'Rooftop Form');
    assert.equal(mapped!.fieldData?.length, 4);
    assert.equal(mapped!.fieldData?.[3]?.name, 'when_are_you_planning_to_install_solar?');
    assert.equal(mapped!.campaignId, 'camp-1');
    assert.equal(mapped!.adsetId, 'set-1');
  });

  it('returns null for missing identity fields and keeps custom answers', () => {
    const mapped = mapMetaLead({
      id: 'lead-2',
      field_data: [{ name: 'do_you_have_an_open_rooftop?', values: ['yes'] }]
    });
    assert.ok(mapped);
    assert.equal(mapped!.fullName, null);
    assert.equal(mapped!.phoneNumber, null);
    assert.equal(mapped!.email, null);
    assert.equal(mapped!.createdTime, null);
    assert.equal(mapped!.fieldData?.[0]?.values?.[0], 'yes');
  });

  it('returns null when Meta lead id is missing', () => {
    assert.equal(mapMetaLead({ id: '' }), null);
  });
});
