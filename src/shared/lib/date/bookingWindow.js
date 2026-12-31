import { addCalendarDays } from './calendarDate.js';

export const BOOKING_WINDOW_DAYS = 180;

export function getMaxBookingDate(todayISO) {
  return addCalendarDays(todayISO, BOOKING_WINDOW_DAYS);
}
