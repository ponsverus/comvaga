import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fetchAppointmentsBusiness } from '../api/dashboardAppointmentsApi';
import { getAppointmentDate } from '../rules/appointmentRules';

const APPOINTMENTS_PAGE_SIZE = 50;
const EMPTY_APPOINTMENT_PAGE = { rows: [], hasMore: false, date: '', version: 0 };

export function useDashboardAppointments({ businessId, professionals, today, todayRef }) {
  const [appointmentPage, setAppointmentPage] = useState(EMPTY_APPOINTMENT_PAGE);
  const [loadingAppointmentPage, setLoadingAppointmentPage] = useState(null);
  const appointmentScopeRef = useRef(null);
  const appointmentRequestRef = useRef(null);
  const appointmentRequestVersion = useRef(0);
  const appointmentPageVersion = useRef(0);
  const appointments = useMemo(() => {
    if (!today || appointmentPage.date === today) return appointmentPage.rows;
    return appointmentPage.rows.filter(appointment => getAppointmentDate(appointment) >= today);
  }, [appointmentPage, today]);
  const appointmentsHasMore = appointmentPage.date === today && appointmentPage.hasMore;
  const appointmentsLoadingMore = loadingAppointmentPage?.businessId === businessId
    && loadingAppointmentPage?.professionals === professionals && loadingAppointmentPage?.date === today;

  useEffect(() => {
    appointmentScopeRef.current = { businessId, professionals };
    return () => { appointmentScopeRef.current = null; };
  }, [businessId, professionals]);

  const applyAppointmentsFirstPage = useCallback((rows, date, version) => {
    if (version < appointmentPageVersion.current) return true;
    appointmentPageVersion.current = version;
    setAppointmentPage({
      date,
      version,
      rows: rows.slice(0, APPOINTMENTS_PAGE_SIZE),
      hasMore: rows.length > APPOINTMENTS_PAGE_SIZE,
    });
    return true;
  }, []);

  const applyAppointmentStatus = useCallback((appointmentId, status) => {
    const version = ++appointmentRequestVersion.current;
    appointmentPageVersion.current = version;
    setAppointmentPage((current) => ({
      ...current,
      version,
      rows: current.rows.map((row) => row.id === appointmentId ? { ...row, status } : row),
    }));
  }, []);

  const reloadAppointments = useCallback(async ({ isActive = () => true, changedAt } = {}) => {
    const scope = appointmentScopeRef.current;
    const date = todayRef.current;
    if (!isActive() || !businessId || !date || scope?.businessId !== businessId
      || !scope.professionals.length) return false;

    const previous = appointmentRequestRef.current;
    // A read started after this write can also refresh the list for that action.
    if (changedAt !== undefined && previous?.scope === scope && previous.date === date
      && previous.startedAt > changedAt) {
      const refreshed = await previous.promise.catch(() => false);
      if (refreshed && isActive() && scope === appointmentScopeRef.current && date === todayRef.current) return true;
      if (!isActive() || scope !== appointmentScopeRef.current || date !== todayRef.current) return false;
    }

    const request = { scope, date, startedAt: performance.now() };
    const version = ++appointmentRequestVersion.current;
    appointmentRequestRef.current = request;
    request.promise = fetchAppointmentsBusiness({
      businessId,
      professionalIds: scope.professionals.map(({ id }) => id),
      startDate: date,
      limit: APPOINTMENTS_PAGE_SIZE + 1,
      cursor: null,
    }).then((rows) => {
      if (appointmentScopeRef.current !== scope || todayRef.current !== date || !isActive()) return false;
      return applyAppointmentsFirstPage(rows, date, version);
    });
    return request.promise;
  }, [applyAppointmentsFirstPage, businessId, todayRef]);

  const loadMoreAppointments = useCallback(async () => {
    const scope = appointmentScopeRef.current;
    const date = todayRef.current;
    if (appointmentsLoadingMore || !appointmentPage.hasMore || !businessId
      || !professionals.length || appointmentPage.date !== date
      || appointmentPage.version !== appointmentPageVersion.current) return;

    const pageVersion = appointmentPage.version;
    const page = { businessId, professionals, date };
    try {
      setLoadingAppointmentPage(page);
      const cursor = appointmentPage.rows.at(-1) ?? null;
      const rows = await fetchAppointmentsBusiness({
        businessId,
        professionalIds: professionals.map(({ id }) => id),
        startDate: date,
        limit: APPOINTMENTS_PAGE_SIZE + 1,
        cursor,
      });
      if (appointmentScopeRef.current !== scope || todayRef.current !== date
        || appointmentPageVersion.current !== pageVersion) return;

      const visibleRows = rows.slice(0, APPOINTMENTS_PAGE_SIZE);
      setAppointmentPage((current) => {
        const existingIds = new Set(current.rows.map((item) => item.id));
        return {
          ...current,
          rows: [...current.rows, ...visibleRows.filter((item) => !existingIds.has(item.id))],
          hasMore: rows.length > APPOINTMENTS_PAGE_SIZE,
        };
      });
    } finally {
      setLoadingAppointmentPage((current) => current === page ? null : current);
    }
  }, [appointmentPage, appointmentsLoadingMore, businessId, professionals, todayRef]);


  const loadInitialAppointments = useCallback(async (businessId, ids, fallbackDate) => {
    const date = todayRef.current || (typeof fallbackDate === 'string' ? fallbackDate : '');
    const version = ++appointmentRequestVersion.current;
    const rows = date && ids.length ? await fetchAppointmentsBusiness({
      businessId,
      professionalIds: ids,
      startDate: date,
      limit: APPOINTMENTS_PAGE_SIZE + 1,
      cursor: null,
    }) : [];
    return { rows, date, version };
  }, [todayRef]);

  const applyInitialAppointments = useCallback(({ rows, date, version }) => {
    if (date === todayRef.current) applyAppointmentsFirstPage(rows, date, version);
  }, [applyAppointmentsFirstPage, todayRef]);

  const clearAppointmentPage = useCallback(() => setAppointmentPage(EMPTY_APPOINTMENT_PAGE), []);
  const resetAppointmentRequests = useCallback(() => {
    appointmentRequestRef.current = null;
    setLoadingAppointmentPage(null);
  }, []);

  return {
    appointments,
    appointmentsHasMore,
    appointmentsLoadingMore,
    reloadAppointments,
    applyAppointmentStatus,
    loadMoreAppointments,
    loadInitialAppointments,
    applyInitialAppointments,
    clearAppointmentPage,
    resetAppointmentRequests,
  };
}
