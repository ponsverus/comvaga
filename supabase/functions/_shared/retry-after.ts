/** HTTP Retry-After supports delay seconds and HTTP dates. Invalid values stay unknown. */
export function parseRetryAfter(value: string | null, now = Date.now()): number | null {
  if (!value?.trim()) return null;
  const text = value.trim();
  const seconds = /^\d+$/.test(text) ? Number(text) : (Date.parse(text) - now) / 1000;
  return Number.isFinite(seconds) && seconds >= 0 && seconds <= 2147483647 ? Math.ceil(seconds) : null;
}
