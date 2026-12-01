import { useCallback, useEffect, useMemo, useState } from 'react';
import { HISTORY_PAGE_SIZE, compareAppointmentDateTimeDesc } from '../utils';
import { fetchAppointmentsBusiness } from '../api/dashboardApi';
import { getRequestErrorKey } from '../../../utils/requestError';
import { useFeedback } from '../../../feedback/useFeedback';

export function useDashboardHistory({
  businessId,
  today,
  partnerProfessionalId,
}) {
  const feedback = useFeedback();
  const [appointmentsHistory, setAppointmentsHistory] = useState([]);
  const [historyCursor, setHistoryCursor] = useState(null);
  const [historyHasMore, setHistoryHasMore] = useState(false);
  const [historyLoadingMore, setHistoryLoadingMore] = useState(false);
  const [historyData, setHistoryData] = useState('');
  const [historyError, setHistoryError] = useState('');

  useEffect(() => {
    setHistoryData((prev) => (prev ? prev : today));
  }, [today]);

  const historyProfessionalIds = useMemo(
    () => (partnerProfessionalId ? [partnerProfessionalId] : []),
    [partnerProfessionalId]
  );

  const fetchHistoryPage = useCallback(async ({ profIds, date, cursor, append }) => {
    const rows = await fetchAppointmentsBusiness({
      businessId,
      professionalIds: profIds,
      startDate: date,
      endDate: date,
      limit: HISTORY_PAGE_SIZE + 1,
      cursor,
    });
    const visibleRows = rows.slice(0, HISTORY_PAGE_SIZE);

    setAppointmentsHistory((prev) => {
      const next = append ? [...prev, ...visibleRows] : visibleRows;
      const seen = new Set();
      return next
        .filter((item) => (seen.has(item.id) ? false : (seen.add(item.id), true)))
        .sort(compareAppointmentDateTimeDesc);
    });
    setHistoryHasMore(rows.length > HISTORY_PAGE_SIZE);
    setHistoryCursor(visibleRows.length ? visibleRows[visibleRows.length - 1] : cursor);
    setHistoryError('');
  }, [businessId]);

  useEffect(() => {
    if (!historyData || !businessId) return;
    setHistoryCursor(null);
    setHistoryHasMore(false);
    setAppointmentsHistory([]);
    setHistoryError('');
    fetchHistoryPage({ profIds: historyProfessionalIds, date: historyData, cursor: null, append: false })
      .catch((error) => {
        const requestKey = getRequestErrorKey(error);
        setAppointmentsHistory([]);
        setHistoryHasMore(false);
        if (requestKey === 'alerts.request_timeout' || requestKey === 'alerts.rate_limit_exceeded') {
          setHistoryError('dashboard.history_load_error');
          return;
        }
        setHistoryError('dashboard.history_load_error');
      });
  }, [fetchHistoryPage, historyData, historyProfessionalIds, businessId]);

  const loadMoreHistory = useCallback(async () => {
    if (historyLoadingMore || !historyHasMore || !businessId) return;
    try {
      setHistoryLoadingMore(true);
      await fetchHistoryPage({ profIds: historyProfessionalIds, date: historyData, cursor: historyCursor, append: true });
    } catch (error) {
      console.warn('Falha ao carregar mais histórico.', error);
      feedback.showMessage('dashboard.history_load_error');
    } finally {
      setHistoryLoadingMore(false);
    }
  }, [
    fetchHistoryPage,
    historyCursor,
    historyData,
    historyHasMore,
    historyLoadingMore,
    historyProfessionalIds,
    feedback,
    businessId,
  ]);

  return {
    appointmentsHistory,
    historyHasMore,
    historyLoadingMore,
    historyError,
    historyData,
    setHistoryData,
    loadMoreHistory,
  };
}
