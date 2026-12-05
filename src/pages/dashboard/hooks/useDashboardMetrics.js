import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fetchDashboardOverview } from '../api/dashboardApi';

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
  const [refreshingOverview, setRefreshingOverview] = useState(false);
  const overviewRunRef = useRef(0);
  const refreshRunRef = useRef(0);
  const filters = useMemo(() => ({
    businessId, today, revenueByDate, revenueByMonth, partnerProfessionalId,
  }), [businessId, today, revenueByDate, revenueByMonth, partnerProfessionalId]);
  const [settledFilters, setSettledFilters] = useState(null);
  const loading = Boolean(businessId && today && revenueByDate && settledFilters !== filters) || refreshingOverview;

  const clearOverview = useCallback(() => {
    setTodayMetrics(null);
    setMetricsTopCards(null);
    setMetricsDay(null);
    setPeriodMetrics(null);
    setNextDayScheduleMetrics(null);
    setMetricsFutureBookings(null);
    setNextAppointment(null);
  }, []);

  const requestOverview = useCallback(({
    id, refDateISO, selectedDateISO, month, profId, silent, isActive = () => true,
  }) => {
    const runId = ++overviewRunRef.current;
    const isCurrent = () => overviewRunRef.current === runId && isActive();
    return fetchDashboardOverview({
      businessId: id,
      refDateISO: String(refDateISO),
      revenueDateISO: String(selectedDateISO),
      period: normalizeMonth(month, refDateISO),
      professionalId: profId,
    })
      .then((overview) => {
        if (!isCurrent()) return false;
        setTodayMetrics(overview.todayMetrics);
        setMetricsTopCards(overview.metricsTopCards);
        setMetricsDay(overview.metricsDay);
        setPeriodMetrics(overview.periodMetrics);
        setNextDayScheduleMetrics(overview.nextDayScheduleMetrics);
        setMetricsFutureBookings(overview.metricsFutureBookings);
        setNextAppointment(overview.nextAppointment);
        return true;
      })
      .catch((error) => {
        if (isCurrent() && !silent) {
          clearOverview();
          onLoadError?.(error);
        }
        return false;
      });
  }, [clearOverview, onLoadError]);

  const loadOverview = useCallback(async (
    id = businessId,
    refDateISO = today,
    selectedDateISO = revenueByDate || today,
    month = revenueByMonth,
    profId = partnerProfessionalId,
    options = {}
  ) => {
    if (!id || !refDateISO || !selectedDateISO) return;
    const silent = !!options?.silent;
    const refreshId = silent ? null : ++refreshRunRef.current;
    if (!silent) setRefreshingOverview(true);
    try {
      await requestOverview({
        id, refDateISO, selectedDateISO, month, profId, silent,
      });
    } finally {
      if (!silent && refreshRunRef.current === refreshId) setRefreshingOverview(false);
    }
  }, [businessId, partnerProfessionalId, requestOverview, revenueByDate, revenueByMonth, today]);

  const refreshOverview = useCallback(({ isActive }) => requestOverview({
    id: businessId,
    refDateISO: today,
    selectedDateISO: revenueByDate || today,
    month: revenueByMonth,
    profId: partnerProfessionalId,
    silent: true,
    isActive,
  }), [businessId, partnerProfessionalId, requestOverview, revenueByDate, revenueByMonth, today]);

  const loadToday = useCallback((id = businessId, profId = partnerProfessionalId, options = {}) => (
    loadOverview(id, today, revenueByDate || today, revenueByMonth, profId, options)
  ), [revenueByDate, revenueByMonth, today, loadOverview, businessId, partnerProfessionalId]);

  const loadDay = useCallback((id = businessId, dateISO = revenueByDate || today, profId = partnerProfessionalId, options = {}) => (
    loadOverview(id, today, dateISO, revenueByMonth, profId, options)
  ), [revenueByDate, revenueByMonth, today, loadOverview, businessId, partnerProfessionalId]);

  const loadMonth = useCallback((id = businessId, refDateISO = today, month = revenueByMonth, profId = partnerProfessionalId, options = {}) => (
    loadOverview(id, refDateISO, revenueByDate || refDateISO, month, profId, options)
  ), [revenueByDate, revenueByMonth, today, loadOverview, businessId, partnerProfessionalId]);

  useEffect(() => {
    if (!filters.businessId || !filters.today || !filters.revenueByDate) return;
    let active = true;
    requestOverview({
      id: filters.businessId,
      refDateISO: filters.today,
      selectedDateISO: filters.revenueByDate,
      month: filters.revenueByMonth,
      profId: filters.partnerProfessionalId,
      silent: false,
      isActive: () => active,
    }).finally(() => {
      if (active) setSettledFilters(filters);
    });
    return () => { active = false; };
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
    loadOverview,
    refreshOverview,
    loadToday,
    loadDay,
    loadMonth,
  };
}
