import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { classifyDemapEligibility, isDemapEligible } from './demapLeadEligibility';

describe('demap eligibility (§120)', () => {
  it('allows no call yet and not-connected statuses', () => {
    assert.equal(classifyDemapEligibility(null), 'not_connected');
    assert.equal(classifyDemapEligibility({ action: 'start' }), 'not_connected');
    assert.equal(classifyDemapEligibility({ action: 'called', statusLabel: 'Call Unanswered' }), 'not_connected');
    assert.equal(classifyDemapEligibility({ action: 'called', statusLabel: 'Duplicate Lead' }), 'not_connected');
    assert.equal(isDemapEligible('not_connected'), true);
  });

  it('allows not interested and lost reasons', () => {
    assert.equal(classifyDemapEligibility({ action: 'not_interested', statusLabel: 'Not Interested' }), 'not_interested');
    assert.equal(
      classifyDemapEligibility({ action: 'called', statusLabel: 'Not Interested Currently' }),
      'not_interested'
    );
    assert.equal(
      classifyDemapEligibility({ action: 'called', statusCategory: 'part_4_rejection_lost', statusLabel: 'Lost Lead' }),
      'not_interested'
    );
  });

  it('blocks follow-up, interested, and leads that already have a quotation', () => {
    assert.equal(classifyDemapEligibility({ action: 'follow_up', statusLabel: 'Callback Later' }), 'follow_up');
    assert.equal(classifyDemapEligibility({ action: 'rescheduled' }), 'follow_up');
    assert.equal(classifyDemapEligibility({ action: 'called', statusLabel: 'Interested' }), 'interested');
    assert.equal(classifyDemapEligibility({ action: 'not_interested' }, true), 'interested');
    assert.equal(isDemapEligible('follow_up'), false);
    assert.equal(isDemapEligible('interested'), false);
  });
});
