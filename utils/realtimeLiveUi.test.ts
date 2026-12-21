import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { liveUiEventsForMutation, realtimeEvents } from './realtime';

const ok = 200;

describe('live UI socket events (§DQ)', () => {
  it('stays silent for GET, login, and failed writes', () => {
    assert.deepEqual(liveUiEventsForMutation('GET', '/api/quotations', ok), []);
    assert.deepEqual(liveUiEventsForMutation('POST', '/api/auth/login', ok), []);
    assert.deepEqual(liveUiEventsForMutation('POST', '/api/inventory-auth/login', 201), []);
    assert.deepEqual(liveUiEventsForMutation('POST', '/api/quotations', 400), []);
    assert.deepEqual(liveUiEventsForMutation('POST', '/api/quotations', 500), []);
    assert.deepEqual(liveUiEventsForMutation('POST', '/api/hr/dealers', ok), []);
  });

  it('emits quotation events for quotation, file login, PI, installation, office outside, and payment', () => {
    const paths = [
      '/api/quotations/q1',
      '/api/admin/quotations/q1/file-login',
      '/api/quotations/q1/pi-upload',
      '/api/admin/quotations/q1/installation-status',
      '/api/admin/office-outside/oo1',
      '/api/admin/quotations/q1/payment-details'
    ];
    for (const path of paths) {
      const events = liveUiEventsForMutation('PATCH', path, ok);
      assert.ok(events.includes(realtimeEvents.backendMutation), path);
      assert.ok(events.includes(realtimeEvents.quotationUpdated), path);
      assert.ok(events.includes(realtimeEvents.quotationsUpdated), path);
    }
  });

  it('emits directory events for user, dealer, and visitor writes', () => {
    for (const path of ['/api/users/u1', '/api/dealers/me', '/api/admin/visitors/v1']) {
      const events = liveUiEventsForMutation('PUT', path, ok);
      assert.ok(events.includes(realtimeEvents.dealerDirectoryUpdated), path);
      assert.equal(events.includes(realtimeEvents.callingActionsUpdated), false, path);
    }
  });

  it('emits calling action and upload events on the matching writes', () => {
    const action = liveUiEventsForMutation('PATCH', '/api/dealers/me/calling-queue/lead1/action', ok);
    assert.ok(action.includes(realtimeEvents.callingActionsUpdated));
    assert.equal(action.includes(realtimeEvents.dealerDirectoryUpdated), false);

    const csv = liveUiEventsForMutation('POST', '/api/hr/leads/upload-csv', 201);
    assert.ok(csv.includes(realtimeEvents.callingUploadsUpdated));
    assert.equal(csv.includes(realtimeEvents.callingActionsUpdated), false);

    const sync = liveUiEventsForMutation('POST', '/api/hr/sheet-sources/sync-all', ok);
    assert.ok(sync.includes(realtimeEvents.callingUploadsUpdated));
  });
});
