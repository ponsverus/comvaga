import { useCallback, useEffect, useState } from 'react';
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
  const [metricsPeriodoData, setMetricsPeriodoData] = useState(null);
  const [nextDayScheduleMetrics, setNextDayScheduleMetrics] = useState(null);
  const [metricsFutureBookings, setMetricsFutureBookings] = useState(null);
  const [nextAppointment, setNextAppointment] = useState(null);
  const [todayMetricsLoading, setTodayMetricsLoading] = useState(false);
  const [metricsTopCardsLoading, setMetricsTopCardsLoading] = useState(false);
  const [dailyMetricsLoading, setDailyMetricsLoading] = useState(false);
  const [metricsPeriodoLoading, setMetricsPeriodoLoading] = useState(false);
  const [nextDayScheduleMetricsLoading, setNextDayScheduleMetricsLoading] = useState(false);
  const [metricsFutureBookingsLoading, setMetricsFutureBookingsLoading] = useState(false);
  const [nextAppointmentLoading, setNextAppointmentLoading] = useState(false);

  const setOverviewLoading = useCallback((loading) => {
    setTodayMetricsLoading(loading);
    setMetricsTopCardsLoading(loading);
    setDailyMetricsLoading(loading);
    setMetricsPeriodoLoading(loading);
    setNextDayScheduleMetricsLoading(loading);
    setMetricsFutureBookingsLoading(loading);
    setNextAppointmentLoading(loading);
  }, []);

  const clearOverview = useCallback(() => {
    setTodayMetrics(null);
    setMetricsTopCards(null);
    setMetricsDay(null);
    setMetricsPeriodoData(null);
    setNextDayScheduleMetrics(null);
    setMetricsFutureBookings(null);
    setNextAppointment(null);
  }, []);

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

    try {
      if (!silent) setOverviewLoading(true);
      const overview = await fetchDashboardOverview({
        businessId: id,
        refDateISO: String(refDateISO),
        revenueDateISO: String(selectedDateISO),
        period: normalizeMonth(month, refDateISO || today),
        professionalId: profId,
      });
      setTodayMetrics(overview.todayMetrics);
      setMetricsTopCards(overview.metricsTopCards);
      setMetricsDay(overview.metricsDay);
      setMetricsPeriodoData(overview.metricsPeriodoData);
      setNextDayScheduleMetrics(overview.nextDayScheduleMetrics);
      setMetricsFutureBookings(overview.metricsFutureBookings);
      setNextAppointment(overview.nextAppointment);
    } catch (error) {
      clearOverview();
      if (!silent && typeof onLoadError === 'function') onLoadError(error);
    } finally {
      if (!silent) setOverviewLoading(false);
    }
  }, [
    clearOverview,
    revenueByDate,
    revenueByMonth,
    today,
    businessId,
    onLoadError,
    partnerProfessionalId,
    setOverviewLoading,
  ]);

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
    if (!businessId || !today || !revenueByDate) return;
    loadOverview(businessId, today, revenueByDate, revenueByMonth, partnerProfessionalId);
  }, [businessId, today, revenueByDate, revenueByMonth, partnerProfessionalId, loadOverview]);

  return {
    todayMetrics,
    metricsTopCards,
    metricsDay,
    metricsPeriodoData,
    nextDayScheduleMetrics,
    metricsFutureBookings,
    nextAppointment,
    todayMetricsLoading,
    metricsTopCardsLoading,
    dailyMetricsLoading,
    metricsPeriodoLoading,
    nextDayScheduleMetricsLoading,
    metricsFutureBookingsLoading,
    nextAppointmentLoading,
    loadOverview,
    loadToday,
    loadDay,
    loadMonth,
  };
}
