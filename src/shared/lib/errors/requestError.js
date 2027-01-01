import { isRateLimitError } from './errorUtils.js';

export function getRequestErrorKey(error, options = {}) {
  const raw = `${error?.code || ''} ${error?.message || ''} ${error?.details || ''} ${error?.hint || ''}`.toLowerCase();

  if (isRateLimitError(error)) {
    return 'alerts.rate_limit_exceeded';
  }

  if (
    raw.includes('timeout')
    || raw.includes('57014')
    || raw.includes('statement timeout')
    || raw.includes('canceling statement due to statement timeout')
    || raw.includes('demorou demais')
  ) {
    return 'alerts.request_timeout';
  }

  if (raw.includes('service_future_bookings_blocked')) {
    return options.serviceFutureBookingsKey || null;
  }

  if (raw.includes('client_future_bookings_blocked')) {
    return 'clientArea.account_delete_future_bookings';
  }

  if (raw.includes('booking_client_cancel_window_closed')) {
    return 'clientArea.booking_cancel_window_closed';
  }

  if (raw.includes('booking_professional_cancel_window_closed')) {
    return 'dashboard.booking_cancel_window_closed';
  }

  if (raw.includes('booking_not_started')) {
    return 'dashboard.booking_not_started';
  }

  return null;
}
