import { useCallback, useRef, useState } from 'react';
import { fetchOfficialDate } from '../../../shared/lib/date/officialClock';
import { isAuthSessionError } from '../../../shared/lib/auth/authSession';
import { useDashboardDayRollover } from './useDashboardDayRollover';

export function useDashboardClock({ rpcSequence, enabled, handleAuthSessionLost }) {
  const [serverNow, setServerNow] = useState(() => ({ ts: null, dow: 0, date: '', source: 'db', minutes: 0 }));
  const [clockUnavailable, setClockUnavailable] = useState(false);
  const [today, setToday] = useState('');

  const todayRef = useRef('');
  const clockRequestRef = useRef(null);
  const fetchNowFromDb = useCallback(() => {
    if (clockRequestRef.current) return clockRequestRef.current;

    const request = fetchOfficialDate(rpcSequence)
      .then((payload) => {
        const date = String(payload.date || '');
        todayRef.current = date;
        setServerNow({ ...payload, receivedAt: Date.now() });
        setToday(date);
        setClockUnavailable(false);
        return date;
      })
      .catch((error) => {
        if (!isAuthSessionError(error)) setClockUnavailable(true);
        throw error;
      })
      .finally(() => { clockRequestRef.current = null; });

    clockRequestRef.current = request;
    return request;
  }, [rpcSequence]);

  const refreshClock = useCallback(async () => {
    try {
      await fetchNowFromDb();
    } catch (error) {
      if (!isAuthSessionError(error)) throw error;
      await handleAuthSessionLost();
    }
  }, [fetchNowFromDb, handleAuthSessionLost]);

  useDashboardDayRollover({ serverNow, enabled, refreshClock });

  return {
    serverNow,
    setServerNow,
    clockUnavailable,
    today,
    setToday,
    todayRef,
    fetchNowFromDb,
  };
}
