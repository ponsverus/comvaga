import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { saveBookingIntent, getBookingIntent, clearBookingIntent, BOOKING_INTENT_TTL_MS } from '../../src/features/booking/bookingIntent.js';

const key = 'comvaga:booking-intent';
const selection = { path: '/v/teste', businessId: 'b1', professionalId: 'p1', serviceId: 's1' };
let values;
beforeEach(() => {
  values = new Map();
  globalThis.window = { localStorage: {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  } };
});
afterEach(() => { delete globalThis.window; });

test('stores only route and identifiers, excluding user data and slot', () => {
  const saved = saveBookingIntent({ ...selection, price: 100, slot: '10:00', email: 'private' });
  assert.deepEqual(getBookingIntent(), saved);
  assert.deepEqual(Object.keys(saved).sort(), ['path', 'businessId', 'professionalId', 'serviceId', 'createdAt'].sort());
});

test('rejects unsafe redirects, malformed identifiers and expired records', () => {
  for (const path of ['https://evil.test', '//evil.test', '/login', '/v/teste?next=evil', '/v/../login', '/v/teste#hash']) {
    assert.equal(saveBookingIntent({ ...selection, path }), null);
  }
  for (const createdAt of [Date.now() - BOOKING_INTENT_TTL_MS, Date.now() + 100000, 'today']) {
    values.set(key, JSON.stringify({ ...selection, createdAt }));
    assert.equal(getBookingIntent(), null);
    assert.equal(values.has(key), false);
  }
  assert.equal(saveBookingIntent({ ...selection, serviceId: '../../x' }), null);
});

test('discards corrupt storage', () => {
  for (const raw of ['{invalid', 'x'.repeat(2049), 'null']) {
    values.set(key, raw);
    assert.equal(getBookingIntent(), null);
    assert.equal(values.has(key), false);
  }
});

test('a stale completion cannot delete a newer choice', () => {
  const previous = saveBookingIntent(selection);
  const next = saveBookingIntent({ ...selection, serviceId: 's2' });
  assert.equal(clearBookingIntent(previous), false);
  assert.deepEqual(getBookingIntent(), next);
  assert.equal(clearBookingIntent(next), true);
  assert.equal(getBookingIntent(), null);
});

test('works without storage access and during server rendering', () => {
  Object.defineProperty(globalThis.window, 'localStorage', { get() { throw new Error('denied'); } });
  assert.equal(saveBookingIntent(selection), null);
  assert.equal(getBookingIntent(), null);
  assert.equal(clearBookingIntent(), false);
  delete globalThis.window;
  assert.equal(saveBookingIntent(selection), null);
  assert.equal(getBookingIntent(), null);
  assert.equal(clearBookingIntent(), false);
});
