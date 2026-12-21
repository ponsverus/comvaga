import test from 'node:test';
import assert from 'node:assert/strict';
import { getDurationError, getServiceSelectionDurationError } from '../../src/entities/service/serviceDuration.js';

test('duration rules accept 5 to 1000 integer minutes without counting the booking buffer', () => {
  for (const value of [5, 480, 540, 600, 1000]) assert.equal(getDurationError(value), null);
  for (const value of [null, '', 0, 1, 4, 5.5, NaN, Infinity]) assert.equal(getDurationError(value), 'invalid_booking_duration');
  assert.equal(getDurationError(1001), 'booking_duration_limit_exceeded');
});

test('selection validates every service and caps the combined duration at 1000', () => {
  const items = (...values) => values.map(duration_minutes => ({ duration_minutes }));
  assert.equal(getServiceSelectionDurationError(items(600, 400)), null);
  assert.equal(getServiceSelectionDurationError(items(600, 401)), 'booking_duration_limit_exceeded');
  assert.equal(getServiceSelectionDurationError(items(4, 30)), 'invalid_booking_duration');
  assert.equal(getServiceSelectionDurationError([]), 'invalid_booking_duration');
});
