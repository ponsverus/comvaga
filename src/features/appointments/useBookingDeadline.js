import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { createOfficialClock } from '../../shared/lib/date/officialClock';

// The database gives São Paulo wall time without an offset. Use the same
// coordinate for booking times so the browser's time zone has no effect.
export function bookingTime(date, time) {
  return Date.parse(`${date}T${time}Z`);
}

export function useBookingDeadline(serverNow, deadlines) {
  const { ts, receivedAt } = serverNow ?? {};
  const currentTime = useMemo(() => createOfficialClock({ ts, receivedAt }), [ts, receivedAt]);

  const getSnapshot = useCallback(() => {
    if (!currentTime) return null;
    const now = currentTime();
    // The snapshot changes only when a visible action reaches its deadline.
    return deadlines.reduce((reached, deadline) => (
      deadline <= now && deadline > reached ? deadline : reached
    ), -Infinity);
  }, [currentTime, deadlines]);

  const subscribe = useCallback((notify) => {
    if (!currentTime || deadlines.length === 0) return () => {};

    let timer;
    const schedule = () => {
      window.clearTimeout(timer);
      const now = currentTime();
      const next = deadlines.reduce((closest, deadline) => (
        deadline > now && deadline < closest ? deadline : closest
      ), Infinity);
      if (Number.isFinite(next)) {
        timer = window.setTimeout(schedule, Math.min(next - now, 2_147_483_647));
      }
      notify();
    };

    schedule();
    document.addEventListener('visibilitychange', schedule);
    window.addEventListener('focus', schedule);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', schedule);
      window.removeEventListener('focus', schedule);
    };
  }, [currentTime, deadlines]);

  return useSyncExternalStore(subscribe, getSnapshot, () => null);
}
