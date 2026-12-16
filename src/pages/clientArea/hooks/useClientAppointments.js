import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '../../../shared/api/supabase';
import { ptBR } from '../../../feedback/messages/ptBR';
import { getRequestErrorKey } from '../../../shared/lib/errors/requestError';
import { cancelClientAppointment, fetchClientAppointments } from '../api/clientAreaApi';
import { PAGE_SIZE, getHasMoreRows, getVisiblePageRows, mergeById } from '../activityPagination';
import { sortByDateThenTimeDesc } from '../bookingPresentation';

export function useClientAppointments({ clientId, clientIdRef, appointmentsReady, checkAppointmentReviews, uiAlert, uiConfirm, feedback, navigate }) {
  const [appointments, setAppointments] = useState([]);
  const [appointmentsPage, setAppointmentsPage] = useState(0);
  const [appointmentsHasMore, setAppointmentsHasMore] = useState(false);
  const [appointmentsLoadingMore, setAppointmentsLoadingMore] = useState(false);

  const fetchAppointments = useCallback(async ({ cursor = null, limit = PAGE_SIZE, clientId: clientIdParam } = {}) => {
    const data = await fetchClientAppointments({
      clientId: clientIdParam,
      limit,
      cursor,
    });
    return (data || []).map(a => ({
      ...a,
      final_price:  a.final_price ?? null,
      date:         String(a.date || ''),
      start_time_label: a.start_time ? String(a.start_time).slice(0, 5) : '',
      services: {
        name:              a.service_name,
        price:             a.service_price,
        offer_price: a.service_offer_price,
      },
      professionals: {
        name:    a.professional_name,
        businesses: {
          name:         a.business_name,
          slug:         a.business_slug,
          logo_path:    a.business_logo_path,
          business_type: a.business_type,
        },
      },
    }));
  }, []);

  const applyInitialAppointments = useCallback((rows) => {
    const visibleRows = getVisiblePageRows(rows);
    setAppointments(visibleRows);
    setAppointmentsPage(0);
    setAppointmentsHasMore(getHasMoreRows(rows));
    checkAppointmentReviews(visibleRows);
  }, [checkAppointmentReviews]);

  const clearAppointments = useCallback(() => {
    setAppointments([]);
    setAppointmentsPage(0);
    setAppointmentsHasMore(false);
  }, []);

  const appointmentsPageRef = useRef(appointmentsPage);
  useEffect(() => { appointmentsPageRef.current = appointmentsPage; }, [appointmentsPage]);

  const realtimeRefreshTimerRef = useRef(null);

  const appointmentReadVersion = useRef(0);
  const appointmentReadRef = useRef(null);
  const appointmentScopeRef = useRef(null);
  const cancelLocks = useRef(new Set());

  useEffect(() => {
    appointmentScopeRef.current = {};
    return () => { appointmentScopeRef.current = null; };
  }, [clientId]);

  const refreshAppointments = useCallback(() => {
    const scope = appointmentScopeRef.current;
    const previous = appointmentReadRef.current;
    if (previous?.scope === scope && previous.version === appointmentReadVersion.current) {
      return previous.promise;
    }

    const version = ++appointmentReadVersion.current;
    const canApply = () => scope !== null && scope === appointmentScopeRef.current
      && version === appointmentReadVersion.current;
    const limit = (appointmentsPageRef.current + 1) * PAGE_SIZE;
    const promise = fetchAppointments({ clientId: clientIdRef.current, limit: limit + 1 }).then((rows) => {
      if (!canApply()) return null;
      const visibleRows = getVisiblePageRows(rows, limit);
      setAppointments(visibleRows);
      setAppointmentsHasMore(getHasMoreRows(rows, limit));
      checkAppointmentReviews(visibleRows);
      return true;
    }).finally(() => {
      if (appointmentReadRef.current?.promise === promise) appointmentReadRef.current = null;
    });
    appointmentReadRef.current = { scope, version, promise };
    return promise;
  }, [checkAppointmentReviews, clientIdRef, fetchAppointments]);

  const subscribeRealtime = useCallback(() => {
    if (!clientId || !appointmentsReady) return undefined;
    let active = true;
    const scheduleRefresh = () => {
      if (realtimeRefreshTimerRef.current) window.clearTimeout(realtimeRefreshTimerRef.current);
      realtimeRefreshTimerRef.current = window.setTimeout(() => {
        realtimeRefreshTimerRef.current = null;
        void refreshAppointments().catch((error) => {
          if (active) console.warn('Falha ao atualizar agendamentos em tempo real.', error);
        });
      }, 1200);
    };

    const channel = supabase
      .channel(`appointments_client:${clientId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'appointments', filter: `client_id=eq.${clientId}` },
        scheduleRefresh
      )
      .subscribe();
    return () => {
      active = false;
      if (realtimeRefreshTimerRef.current) {
        window.clearTimeout(realtimeRefreshTimerRef.current);
        realtimeRefreshTimerRef.current = null;
      }
      supabase.removeChannel(channel);
    };
  }, [clientId, refreshAppointments, appointmentsReady]);

  const cancelAppointment = async (appointmentId) => {
    const locks = cancelLocks.current;
    if (locks.has(appointmentId)) return;
    locks.add(appointmentId);
    const scope = appointmentScopeRef.current;
    const isCurrent = () => scope !== null && appointmentScopeRef.current === scope;

    try {
      const ok = await uiConfirm('clientArea.booking_cancel_confirm', 'warning');
      if (!ok || !isCurrent()) return;
      try {
        await cancelClientAppointment(appointmentId);
      } catch (error) {
        if (!isCurrent()) return;
        const requestKey = getRequestErrorKey(error);
        await uiAlert(requestKey || 'clientArea.booking_cancel_error', requestKey ? 'warning' : 'error');
        return;
      }
      if (!isCurrent()) return;
      appointmentReadVersion.current += 1;
      setAppointments((rows) => rows.map((row) => row.id === appointmentId
        ? { ...row, status: 'canceled_by_client' } : row));
      await feedback.refreshAfterAction({
        successKey: 'clientArea.booking_canceled',
        errorKey: 'alerts.action_refresh_failed',
        refreshSuccessKey: 'alerts.action_refresh_succeeded',
        refreshFailureKey: 'alerts.action_refresh_retry_failed',
        params: { data: ptBR.alerts.action_refresh_targets.appointments },
        isCurrent,
        refresh: refreshAppointments,
      });
    } finally {
      locks.delete(appointmentId);
    }
  };

  const rebookAppointment = (appointment) => {
    const slug = String(appointment?.business_slug || '').trim();
    const professionalId = appointment?.professional_id || null;
    const serviceId = appointment?.service_id || null;
    if (!slug || !professionalId || !serviceId) {
      uiAlert('clientArea.rebook_unavailable', 'warning');
      return;
    }
    navigate(`/v/${slug}`, {
      state: {
        rebook: {
          professionalId,
          serviceId,
        },
      },
    });
  };

  const loadMoreAppointments = async () => {
    if (appointmentsLoadingMore || !appointmentsHasMore) return;
    const version = appointmentReadVersion.current;
    const scope = appointmentScopeRef.current;
    const isCurrent = () => scope !== null && appointmentScopeRef.current === scope
      && version === appointmentReadVersion.current;
    try {
      setAppointmentsLoadingMore(true);
      const nextPage = appointmentsPage + 1;
      const cursor = appointments.length ? appointments[appointments.length - 1] : null;
      const rows = await fetchAppointments({ clientId, cursor, limit: PAGE_SIZE + 1 });
      if (!isCurrent()) return;
      const visibleRows = getVisiblePageRows(rows);
      const merged = mergeById(appointments, visibleRows);
      setAppointments(merged);
      checkAppointmentReviews(merged);
      setAppointmentsPage(nextPage);
      setAppointmentsHasMore(getHasMoreRows(rows));
    } catch {
      if (isCurrent()) uiAlert('clientArea.load_more_appointments_error', 'warning');
    } finally {
      setAppointmentsLoadingMore(false);
    }
  };

  const appointmentsByStatus = useMemo(() => {
    const open = [], canceled = [], completed = [];
    for (const a of (appointments || [])) {
      const st = String(a?.status || '');
      if (st === 'completed')           completed.push(a);
      else if (st.includes('canceled')) canceled.push(a);
      else                              open.push(a);
    }
    return {
      open:    sortByDateThenTimeDesc(open),
      canceled: sortByDateThenTimeDesc(canceled),
      completed: sortByDateThenTimeDesc(completed),
    };
  }, [appointments]);

  return {
    appointments,
    appointmentsHasMore,
    appointmentsLoadingMore,
    appointmentsByStatus,
    fetchAppointments,
    applyInitialAppointments,
    clearAppointments,
    subscribeRealtime,
    cancelAppointment,
    rebookAppointment,
    loadMoreAppointments,
  };
}
