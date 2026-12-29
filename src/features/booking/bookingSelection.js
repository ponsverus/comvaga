import { getServiceSelectionDurationError } from '../../entities/service/serviceDuration.js';

// Each item becomes an appointment; normal client bookings share ten slots per minute.
export const MAX_CLIENT_BOOKING_ITEMS = 10;
export function getBookingItemCountError(count, assisted = false) {
  return !assisted && count > MAX_CLIENT_BOOKING_ITEMS ? 'booking_item_limit_exceeded' : null;
}
export function getBookingSelectionError(services, assisted = false) {
  return getBookingItemCountError(services?.length || 0, assisted)
    || getServiceSelectionDurationError(services);
}
