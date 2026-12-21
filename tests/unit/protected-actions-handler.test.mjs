import assert from 'node:assert/strict';
import test from 'node:test';
import { createProtectedActionHandler } from '../../supabase/functions/_shared/protected-actions-handler.ts';
import { getRequestErrorKey } from '../../src/shared/lib/errors/requestError.js';

const allowed = { data: { allowed: true, action_allowed: true, retry_after: 0 }, error: null };
const databaseDetails = { details: 'internal detail', hint: 'internal hint' };

function callAction(domain, action, deps) {
  const handler = createProtectedActionHandler(domain, {
    authenticate: async () => 'fixture-actor',
    consume: async () => allowed,
    ...deps,
  });
  return handler(new Request('https://fixture.invalid', {
    method: 'POST',
    headers: { authorization: 'Bearer test-token' },
    body: JSON.stringify({ action }),
  }));
}

function rejectAction(domain, action, error) {
  return callAction(domain, action, {
    execute: async () => ({ data: null, error: { ...databaseDetails, ...error } }),
  });
}

test('protected actions preserve only public database error fields', async (t) => {
  const log = t.mock.method(console, 'error', () => {});
  for (const [domain, action, code, dbMessage, publicMessage, status, requestKey] of [
    ['bookings', 'create_booking', '23P01', 'internal exclusion constraint name', 'slot_conflict', 400],
    ['bookings', 'create_booking', 'P0001', 'slot_outside_working_hours', 'slot_outside_working_hours', 400],
    ['bookings', 'create_booking', 'P0001', 'invalid_booking_duration', 'invalid_booking_duration', 400],
    ['bookings', 'create_multiple_assisted_bookings', 'P0001', 'booking_duration_limit_exceeded', 'booking_duration_limit_exceeded', 400],
    ['bookings', 'cancel_client_booking', 'P0001', 'booking_client_cancel_window_closed', 'booking_client_cancel_window_closed', 400, 'clientArea.booking_cancel_window_closed'],
    ['management', 'delete_service', '42501', 'service_future_bookings_blocked', 'service_future_bookings_blocked', 403],
    ['management', 'approve_partner_professional', 'P0001', 'professional_capacity_review_required: professional capacity review required', 'professional_capacity_review_required: professional capacity review required', 400],
    ['management', 'delete_professional_account', '23503', 'account_delete_owned_businesses_blocked', 'account_delete_owned_businesses_blocked', 400],
    ['reviews', 'create_professional_review', 'P0001', 'review_already_exists', 'review_already_exists', 400],
    ['management', 'delete_business', '57014', 'canceling statement due to statement timeout', 'request_timeout', 503, 'alerts.request_timeout'],
  ]) {
    const response = await rejectAction(domain, action, { code, message: dbMessage });
    assert.equal(response.status, status);
    const payload = await response.json();
    assert.deepEqual(payload, { code, message: publicMessage });
    if (requestKey) assert.equal(getRequestErrorKey(payload), requestKey);
  }
  assert.equal(log.mock.callCount(), 1);
  assert.equal(log.mock.calls[0].arguments[1].error.code, '57014');
});

test('unexpected database errors reach only the server logs', async (t) => {
  const log = t.mock.method(console, 'error', () => {});
  for (const error of [
    { code: 'XX000', message: 'internal database error' },
    { code: 'P0001', message: 'slot_outside_working_hours: internal details' },
    { code: '42501', message: 'service_role_required' },
    { code: '42501', message: 'permission denied for relation' },
    { code: 'PGRST', message: '{"code":"unexpected","message":"internal text"}', details: '{"status":429}' },
  ]) {
    const response = await rejectAction('bookings', 'create_booking', error);
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), {
      code: 'protected_action_unavailable',
      message: 'Action temporarily unavailable. Try again.',
    });
    assert.equal(log.mock.calls.at(-1).arguments[1].error.message, error.message);
  }
  assert.equal(log.mock.callCount(), 5);
});

test('rate limits preserve the public code and the edge retry header', async () => {
  const limiterResponse = await callAction('reviews', 'create_business_review', {
    consume: async () => ({
      data: { allowed: false, action_allowed: true, retry_after: 23 },
      error: null,
    }),
  });
  assert.equal(limiterResponse.status, 429);
  assert.equal(limiterResponse.headers.get('Retry-After'), '23');
  const publicLimit = await limiterResponse.json();
  assert.equal(publicLimit.code, 'RATE_LIMIT_EXCEEDED');

  const databaseResponse = await rejectAction('reviews', 'create_business_review', {
    code: 'PGRST',
    message: JSON.stringify({ code: 'RATE_LIMIT_EXCEEDED', message: 'database text', ...databaseDetails }),
    details: '{"status":429}',
  });
  assert.equal(databaseResponse.status, 429);
  assert.deepEqual(await databaseResponse.json(), publicLimit);
});
