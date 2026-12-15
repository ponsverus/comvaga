import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fetchDashboardOverview } from '../api/dashboardReportingApi';

function normalizeMonth(value, todayISO) {
  const raw = String(value || '').trim();
  if (/^\d{4}-\d{2}$/.test(raw)) return raw;
  const todayMonth = String(todayISO || '').slice(0, 7);
  return /^\d{4}-\d{2}$/.test(todayMonth) ? todayMonth : '';
}

export function useDashboardMetrics({
  businessId,
  today,
  revenueByDate,
  revenueByMonth,
  partnerProfessionalId,
  onLoadError,
}) {
  const [todayMetrics, setTodayMetrics] = useState(null);
  const [metricsTopCards, setMetricsTopCards] = useState(null);
  const [metricsDay, setMetricsDay] = useState(null);
  const [periodMetrics, setPeriodMetrics] = useState(null);
  const [nextDayScheduleMetrics, setNextDayScheduleMetrics] = useState(null);
  const [metricsFutureBookings, setMetricsFutureBookings] = useState(null);
  const [nextAppointment, setNextAppointment] = useState(null);
  const scopeRef = useRef(null);
  const filters = useMemo(() => ({
    businessId, today, revenueByDate, revenueByMonth, partnerProfessionalId,
  }), [businessId, today, revenueByDate, revenueByMonth, partnerProfessionalId]);
  const [settledFilters, setSettledFilters] = useState(null);
  const loading = Boolean(businessId && today && revenueByDate && settledFilters !== filters);

  const clearOverview = useCallback(() => {
    setTodayMetrics(null);
    setMetricsTopCards(null);
    setMetricsDay(null);
    setPeriodMetrics(null);
    setNextDayScheduleMetrics(null);
    setMetricsFutureBookings(null);
    setNextAppointment(null);
  }, []);

  const requestOverview = useCallback((scope, { silent, isActive = () => true }) => {
    const { filters } = scope;
    const runId = ++scope.runId;
    const isCurrent = () => scopeRef.current === scope && scope.runId === runId && isActive();

    return fetchDashboardOverview({
      businessId: filters.businessId,
      refDateISO: filters.today,
      revenueDateISO: filters.revenueByDate,
      period: normalizeMonth(filters.revenueByMonth, filters.today),
      professionalId: filters.partnerProfessionalId,
    }).then((overview) => {
      if (!isCurrent()) return false;

      setTodayMetrics(overview.todayMetrics);
      setMetricsTopCards(overview.metricsTopCards);
      setMetricsDay(overview.metricsDay);
      setPeriodMetrics(overview.periodMetrics);
      setNextDayScheduleMetrics(overview.nextDayScheduleMetrics);
      setMetricsFutureBookings(overview.metricsFutureBookings);
      setNextAppointment(overview.nextAppointment);
      return true;
    }).catch((error) => {
      if (isCurrent() && !silent) {
        clearOverview();
        onLoadError?.(error);
      }
      return false;
    });
  }, [clearOverview, onLoadError]);

  const refreshOverview = useCallback(async ({ isActive = () => true } = {}) => {
    const matchesBusiness = (scope) => scope && scope.filters.businessId === businessId
      && scope.filters.partnerProfessionalId === partnerProfessionalId;

    // Finish a filter change before starting a silent refresh. A mutation may
    // also finish after a filter change, so use the current filters in that business.
    let scope = scopeRef.current;
    while (isActive() && matchesBusiness(scope) && scope.foreground) {
      await scope.foreground;
      scope = scopeRef.current;
    }
    if (!isActive() || !matchesBusiness(scope)) return false;
    return requestOverview(scope, { silent: true, isActive });
  }, [businessId, partnerProfessionalId, requestOverview]);

  useEffect(() => {
    if (!filters.businessId || !filters.today || !filters.revenueByDate) return;
    const scope = { filters, runId: 0, foreground: null };
    scopeRef.current = scope;
    scope.foreground = requestOverview(scope, { silent: false }).finally(() => {
      scope.foreground = null;
      if (scopeRef.current === scope) setSettledFilters(filters);
    });
    return () => { scopeRef.current = null; };
  }, [filters, requestOverview]);

  return {
    todayMetrics,
    metricsTopCards,
    metricsDay,
    periodMetrics,
    nextDayScheduleMetrics,
    metricsFutureBookings,
    nextAppointment,
    todayMetricsLoading: loading,
    metricsTopCardsLoading: loading,
    dailyMetricsLoading: loading,
    periodMetricsLoading: loading,
    nextDayScheduleMetricsLoading: loading,
    metricsFutureBookingsLoading: loading,
    nextAppointmentLoading: loading,
    refreshOverview,
  };
}
