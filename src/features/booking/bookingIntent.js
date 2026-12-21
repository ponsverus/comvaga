// Keep only the selection; prices and available slots are checked again on return.
const STORAGE_KEY = 'comvaga:booking-intent';
export const BOOKING_INTENT_TTL_MS = 60 * 60 * 1000;
const fields = ['path', 'businessId', 'professionalId', 'serviceId', 'createdAt'];

function validateIntent(value) {
  if (!value || typeof value !== 'object') return null;
  if (typeof value.path !== 'string' || value.path.length > 200
    || !/^\/v\/[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value.path)) return null;
  for (const key of ['businessId', 'professionalId', 'serviceId']) {
    if (typeof value[key] !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(value[key])) return null;
  }
  const age = Date.now() - value.createdAt;
  if (!Number.isSafeInteger(value.createdAt) || age < 0 || age >= BOOKING_INTENT_TTL_MS) return null;
  return Object.fromEntries(fields.map(key => [key, value[key]]));
}

export function saveBookingIntent(selection) {
  if (typeof window === 'undefined') return null;
  const intent = validateIntent({ ...selection, createdAt: Date.now() });
  if (!intent) return null;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(intent));
    return intent;
  } catch {
    return null;
  }
}

export function getBookingIntent() {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    let parsed;
    try { parsed = raw.length <= 2048 ? JSON.parse(raw) : null; }
    catch { window.localStorage.removeItem(STORAGE_KEY); return null; }
    const intent = validateIntent(parsed);
    if (!intent) window.localStorage.removeItem(STORAGE_KEY);
    return intent;
  } catch {
    return null;
  }
}

export function clearBookingIntent(expected) {
  if (typeof window === 'undefined') return false;
  try {
    if (expected) {
      const current = getBookingIntent();
      if (!current || fields.some(key => current[key] !== expected[key])) return false;
    }
    window.localStorage.removeItem(STORAGE_KEY);
    return true;
  } catch {
    return false;
  }
}
