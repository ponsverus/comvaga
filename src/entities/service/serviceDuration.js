export const MIN_SERVICE_DURATION_MINUTES = 5;
export const MAX_BOOKING_DURATION_MINUTES = 1000;

export function getDurationError(value) {
  const minutes = Number(value);
  if (!Number.isInteger(minutes) || minutes < MIN_SERVICE_DURATION_MINUTES) return 'invalid_booking_duration';
  if (minutes > MAX_BOOKING_DURATION_MINUTES) return 'booking_duration_limit_exceeded';
  return null;
}

export function getServiceSelectionDurationError(services) {
  if (!Array.isArray(services) || !services.length) return 'invalid_booking_duration';
  let total = 0;
  for (const service of services) {
    const error = getDurationError(service?.duration_minutes);
    if (error) return error;
    total += Number(service.duration_minutes);
  }
  return getDurationError(total);
}
