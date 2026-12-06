import { useEffect } from 'react';

const DAY_MS = 24 * 60 * 60 * 1000;
const RETRY_DELAY_MS = 45_000;

export function useDashboardDayRollover({ serverNow, enabled, refreshClock }) {
  useEffect(() => {
    if (!enabled || serverNow.receivedAt == null || typeof serverNow.ts !== 'string') return;
    // The RPC returns São Paulo wall time without an offset. Use UTC arithmetic
    // on that value so the browser's time zone cannot change the day boundary.
    // Second precision is enough and avoids parsing PostgreSQL's fractional seconds.
    const serverTime = Date.parse(`${serverNow.ts.slice(0, 19)}Z`);
    const midnight = Date.parse(`${serverNow.date}T00:00:00Z`) + DAY_MS;
    if (!Number.isFinite(serverTime) || !Number.isFinite(midnight)) return;

    let timer;
    let active = true;
    let checking = false;
    let dayWithScheduledRetry;

    const currentServerTime = () => serverTime + Math.max(0, Date.now() - serverNow.receivedAt);
    const schedule = (at = midnight) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(check, Math.max(0, at - currentServerTime()));
    };

    const check = async () => {
      if (!active || checking || document.hidden) return;
      const now = currentServerTime();
      if (now < midnight) {
        schedule();
        return;
      }

      checking = true;
      window.clearTimeout(timer);
      try {
        await refreshClock();
      } catch {
        if (active) {
          const failedAt = currentServerTime();
          const day = Math.floor(failedAt / DAY_MS);
          const nextMidnight = (day + 1) * DAY_MS;
          // Schedule one short retry per day. Visibility and online events can
          // still check immediately and replace the scheduled attempt.
          if (dayWithScheduledRetry !== day) {
            dayWithScheduledRetry = day;
            schedule(Math.min(failedAt + RETRY_DELAY_MS, nextMidnight));
          } else {
            schedule(nextMidnight);
          }
        }
      } finally {
        checking = false;
      }
    };

    schedule();
    document.addEventListener('visibilitychange', check);
    window.addEventListener('online', check);
    return () => {
      active = false;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('online', check);
    };
  }, [enabled, refreshClock, serverNow]);
}
