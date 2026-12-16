import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { HISTORY_PAGE_SIZE, compareAppointmentDateTimeDesc } from '../rules/appointmentRules';
import { fetchAppointmentsBusiness } from '../api/dashboardAppointmentsApi';
import { useFeedback } from '../../../feedback/useFeedback';

export function useDashboardHistory({
  businessId,
  today,
  partnerProfessionalId,
  isVisible = true,
}) {
  const feedback = useFeedback();
  const [appointmentsHistory, setAppointmentsHistory] = useState([]);
  const [historyCursor, setHistoryCursor] = useState(null);
  const [historyHasMore, setHistoryHasMore] = useState(false);
  const [historyLoadingMore, setHistoryLoadingMore] = useState(false);
  const [selectedHistoryDate, setHistoryData] = useState('');
  const [defaultHistoryDate, setDefaultHistoryDate] = useState(today);
  if (today && (!defaultHistoryDate || (isVisible && defaultHistoryDate !== today))) {
    setDefaultHistoryDate(today);
  }
  const historyData = selectedHistoryDate || defaultHistoryDate;
  const [historyError, setHistoryError] = useState('');
  const [previousFilter, setPreviousFilter] = useState({ businessId, historyData, partnerProfessionalId });
  const requestScope = useRef(null);

  if (previousFilter.businessId !== businessId || previousFilter.historyData !== historyData
    || previousFilter.partnerProfessionalId !== partnerProfessionalId) {
    setPreviousFilter({ businessId, historyData, partnerProfessionalId });
    setHistoryCursor(null);
    setHistoryHasMore(false);
    setAppointmentsHistory([]);
    setHistoryError('');
    setHistoryLoadingMore(false);
  }

  const historyProfessionalIds = useMemo(
    () => (partnerProfessionalId ? [partnerProfessionalId] : []),
    [partnerProfessionalId]
  );

  const fetchHistoryPage = useCallback(async ({ profIds, date, cursor, append, isCurrent }) => {
    const rows = await fetchAppointmentsBusiness({
      businessId,
      professionalIds: profIds,
      startDate: date,
      endDate: date,
      limit: HISTORY_PAGE_SIZE + 1,
      cursor,
    });
    if (!isCurrent()) return;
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
    const scope = {};
    requestScope.current = scope;
    const isCurrent = () => requestScope.current === scope;
    fetchHistoryPage({ profIds: historyProfessionalIds, date: historyData, cursor: null, append: false, isCurrent })
      .catch(() => {
        if (isCurrent()) setHistoryError('dashboard.history_load_error');
      });
    return () => { requestScope.current = null; };
  }, [fetchHistoryPage, historyData, historyProfessionalIds, businessId]);

  const loadMoreHistory = useCallback(async () => {
    if (historyLoadingMore || !historyHasMore || !businessId) return;
    const scope = requestScope.current;
    if (!scope) return;
    const isCurrent = () => requestScope.current === scope;
    try {
      setHistoryLoadingMore(true);
      await fetchHistoryPage({ profIds: historyProfessionalIds, date: historyData, cursor: historyCursor, append: true, isCurrent });
    } catch (error) {
      if (!isCurrent()) return;
      console.warn('Falha ao carregar mais histórico.', error);
      feedback.showMessage('dashboard.history_load_error');
    } finally {
      if (isCurrent()) setHistoryLoadingMore(false);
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
