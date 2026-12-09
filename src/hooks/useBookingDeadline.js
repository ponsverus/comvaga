import { useCallback, useSyncExternalStore } from 'react';

// The database gives São Paulo wall time without an offset. Use the same
// coordinate for booking times so the browser's time zone has no effect.
export function bookingTime(date, time) {
  return Date.parse(`${date}T${time}Z`);
}

export function useBookingDeadline(serverNow, deadlines) {
  const sampledTime = Date.parse(`${serverNow?.ts}Z`);
  const receivedAt = serverNow?.receivedAt;
  const currentTime = useCallback(() => {
    if (!Number.isFinite(sampledTime) || !Number.isFinite(receivedAt)) return null;
    return sampledTime + Math.max(0, Date.now() - receivedAt);
  }, [sampledTime, receivedAt]);

  const getSnapshot = useCallback(() => {
    const now = currentTime();
    if (now === null) return null;
    // The snapshot changes only when a visible action reaches its deadline.
    return deadlines.reduce((reached, deadline) => (
      deadline <= now && deadline > reached ? deadline : reached
    ), -Infinity);
  }, [currentTime, deadlines]);

  const subscribe = useCallback((notify) => {
    if (currentTime() === null || deadlines.length === 0) return () => {};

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
