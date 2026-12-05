import { useEffect } from 'react';

const DAY_MS = 24 * 60 * 60 * 1000;

export function useDashboardDayRollover({ serverNow, enabled, refreshClock }) {
  useEffect(() => {
    if (!enabled || serverNow.receivedAt == null || !serverNow.ts) return;
    // The RPC returns São Paulo wall time without an offset. Use UTC arithmetic
    // on that value so the browser's time zone cannot change the day boundary.
    const serverTime = Date.parse(`${serverNow.ts}Z`);
    const midnight = Date.parse(`${serverNow.date}T00:00:00Z`) + DAY_MS;
    if (!Number.isFinite(serverTime) || !Number.isFinite(midnight)) return;

    let timer;
    let active = true;
    let checking = false;
    let nextCheck = midnight;

    const currentServerTime = () => serverTime + Math.max(0, Date.now() - serverNow.receivedAt);
    const schedule = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(check, Math.max(0, nextCheck - currentServerTime()));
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
        // A visible/online transition can retry. Otherwise wait for the next day.
        if (active) {
          nextCheck = midnight + (Math.floor((currentServerTime() - midnight) / DAY_MS) + 1) * DAY_MS;
          schedule();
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
