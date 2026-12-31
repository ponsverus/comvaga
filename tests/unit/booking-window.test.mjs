import test from 'node:test';
import assert from 'node:assert/strict';
import { BOOKING_WINDOW_DAYS, getMaxBookingDate } from '../../src/shared/lib/date/bookingWindow.js';
import { addCalendarDays } from '../../src/shared/lib/date/calendarDate.js';
import { overview } from '../../src/feedback/messages/ptBR/dashboard/overview.js';

test('booking window uses the official calendar date across month, year and leap day boundaries', () => {
  assert.equal(BOOKING_WINDOW_DAYS, 180);
  assert.equal(getMaxBookingDate('2026-12-31'), '2027-06-29');
  assert.equal(getMaxBookingDate('2024-02-29'), '2024-08-27');
  assert.equal(getMaxBookingDate('2026-07-05'), '2027-01-01');
  assert.equal(getMaxBookingDate(''), '');
  assert.equal(getMaxBookingDate(null), '');
  assert.equal(addCalendarDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addCalendarDays('2024-02-28', 1), '2024-02-29');
});

test('projection feedback uses the shared booking window', () => {
  assert.equal(overview.projection_date_invalid.body,
    `Selecione uma data entre hoje e os próximos ${BOOKING_WINDOW_DAYS} dias para consultar a agenda e a receita prevista.`);
});
