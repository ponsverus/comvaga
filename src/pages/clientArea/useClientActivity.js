import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '../../shared/api/supabase';
import { ptBR } from '../../feedback/messages/ptBR';
import { useReviewPublicationConsent } from '../../features/reviews/useReviewPublicationConsent';
import { isRateLimitError } from '../../shared/lib/errors/errorUtils';
import { setFavorite } from '../../features/favorites/favorites';
import { getRequestErrorKey } from '../../shared/lib/errors/requestError';
import { usePageRequests } from '../../shared/hooks/usePageRequests';
import { useSectionLoads } from '../../shared/hooks/useSectionLoads';
import {
  cancelClientAppointment,
  createBookingReview,
  fetchClientAppointments,
  fetchClientFavorites,
  fetchReviewedBookings,
} from './api/clientAreaApi';
import { PAGE_SIZE, mergeById, sortByDateThenTimeDesc } from './utils';

export function useClientActivity({ clientId, uiAlert, uiConfirm, feedback, navigate }) {
  const { sections, loadSection, resetSections } = useSectionLoads();
  const activityScope = useRef({});
  const completedRows = useRef([]);
  const reviewCheckFailed = useRef(false);
  useEffect(() => () => { activityScope.current = null; }, []);
  const [appointments, setAppointments] = useState([]);
  const [favorites, setFavorites] = useState([]);
  const [appointmentsPage, setAppointmentsPage] = useState(0);
  const [appointmentsHasMore, setAppointmentsHasMore] = useState(false);
  const [favoritesHasMore, setFavoritesHasMore] = useState(false);
  const [appointmentsLoadingMore, setAppointmentsLoadingMore] = useState(false);
  const [favoritesLoadingClient, setFavoritesLoadingClient] = useState(null);
  const favoritesLoadingMore = Boolean(clientId && favoritesLoadingClient === clientId);
  const [favoritesPageFailure, setFavoritesPageFailure] = useState(null);
  const favoritesPageVersion = useRef(0);
  const { runPageRequest, abortPages } = usePageRequests();
  const [removingFavoriteId, setRemovingFavoriteId] = useState(null);
  const removingFavoriteRef = useRef(false);
  const [reviewsByAppointment, setReviewsByAppointment] = useState({});
  const [reviewLoading, setReviewLoading] = useState(false);
  const [reviewTarget, setReviewTarget] = useState(null);
  const [reviewRating, setReviewRating] = useState(0);
  const [reviewText, setReviewText] = useState('');
  const reviewSubmitLock = useRef(false);
  const confirmReviewPublication = useReviewPublicationConsent(JSON.stringify([clientId, reviewTarget?.id]));

  const getVisiblePageRows = useCallback((rows, limit = PAGE_SIZE) => (rows || []).slice(0, limit), []);
  const getHasMoreRows = useCallback((rows, limit = PAGE_SIZE) => (rows || []).length > limit, []);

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

  const fetchFavorites = useCallback(async ({ cursor = null, limit = PAGE_SIZE, clientId: clientIdParam, signal } = {}) => {
    const data = await fetchClientFavorites({
      clientId: clientIdParam,
      limit,
      cursor,
      signal,
    });
    return (data || []).map(f => ({
      id: f.id,
      created_at: f.created_at,
      type: f.favorite_type,
      targetId: f.favorite_type === 'business' ? f.business_id : f.professional_id,
      businesses: f.favorite_type === 'business' && f.business_name
        ? { name: f.business_name, slug: f.business_slug, logo_path: f.business_logo_path, business_type: f.business_type }
        : null,
      professionals: f.favorite_type === 'professional' && f.professional_name
        ? { name: f.professional_name, businesses: f.professional_business_slug ? { slug: f.professional_business_slug } : null }
        : null,
    }));
  }, []);

  const checkAppointmentReviews = useCallback((rows) => {
    completedRows.current = rows.filter(({ status, id }) => status === 'completed' && id);
    if (reviewCheckFailed.current) return;
    const scope = activityScope.current;
    loadSection('reviews', {
      isActive: () => activityScope.current === scope,
      load: async () => {
        const ids = completedRows.current.map(({ id }) => id);
        const reviews = ids.length ? await fetchReviewedBookings(ids) : [];
        return { ids, reviews };
      },
      apply: ({ ids, reviews }) => {
        reviewCheckFailed.current = false;
        const checked = Object.fromEntries(ids.map((id) => [id, false]));
        for (const review of reviews) {
          if (review.booking_id) checked[review.booking_id] = review.id || true;
        }
        setReviewsByAppointment((current) => {
          for (const id of ids) {
            if (current[id] && !checked[id]) checked[id] = current[id];
          }
          return { ...current, ...checked };
        });
      },
      handleError: () => {
        reviewCheckFailed.current = true;
        return false;
      },
    });
  }, [loadSection]);

  const applyInitialAppointments = useCallback((rows) => {
    const visibleRows = getVisiblePageRows(rows);
    setAppointments(visibleRows);
    setAppointmentsPage(0);
    setAppointmentsHasMore(getHasMoreRows(rows));
    checkAppointmentReviews(visibleRows);
  }, [checkAppointmentReviews, getHasMoreRows, getVisiblePageRows]);

  const resetFavoritePagination = useCallback(() => {
    favoritesPageVersion.current += 1;
    abortPages();
    setFavoritesLoadingClient(null);
    setFavoritesPageFailure(null);
  }, [abortPages]);

  const applyInitialFavorites = useCallback((rows) => {
    resetFavoritePagination();
    setFavorites(getVisiblePageRows(rows));
    setFavoritesHasMore(getHasMoreRows(rows));
  }, [getHasMoreRows, getVisiblePageRows, resetFavoritePagination]);

  const clearActivity = useCallback(() => {
    activityScope.current = {};
    resetFavoritePagination();
    completedRows.current = [];
    reviewCheckFailed.current = false;
    resetSections();
    setAppointments([]);
    setFavorites([]);
    setAppointmentsPage(0);
    setAppointmentsHasMore(false);
    setFavoritesHasMore(false);
    setReviewsByAppointment({});
    setReviewTarget(null);
  }, [resetFavoritePagination, resetSections]);

  const clientIdRef = useRef(clientId);
  useEffect(() => {
    clientIdRef.current = clientId;
    return () => {
      clientIdRef.current = null;
      favoritesPageVersion.current += 1;
      abortPages();
    };
  }, [abortPages, clientId]);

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
  }, [checkAppointmentReviews, fetchAppointments, getHasMoreRows, getVisiblePageRows]);

  const subscribeRealtime = useCallback(() => {
    if (!clientId || sections.appointments?.status !== 'ready') return undefined;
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
  }, [clientId, refreshAppointments, sections.appointments?.status]);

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

  const openReview = (appointment) => {
    const alreadyOpen = reviewTarget?.id === appointment?.id;
    setReviewTarget(alreadyOpen ? null : appointment);
    setReviewRating(0);
    setReviewText('');
  };

  const submitAppointmentReview = async () => {
    if (!reviewTarget?.id || reviewSubmitLock.current) return;
    if (!Number.isInteger(reviewRating) || reviewRating < 1 || reviewRating > 5) return;
    reviewSubmitLock.current = true;
    try {
      const consent = await confirmReviewPublication();
      if (!consent) return;
      setReviewLoading(true);
      await createBookingReview({
        bookingId: reviewTarget.id,
        rating: reviewRating,
        comment: reviewText,
        consent,
      });
      setReviewsByAppointment((prev) => ({
        ...prev,
        [reviewTarget.id]: true,
      }));
      setReviewTarget(null);
      setReviewText('');
      setReviewRating(0);
      feedback.showMessage('showcase.review_sent');
    } catch (e) {
      const requestKey = getRequestErrorKey(e);
      if (requestKey === 'alerts.rate_limit_exceeded' || isRateLimitError(e)) {
        feedback.showMessage('clientArea.review_rate_limit', { variant: 'warning' });
        return;
      }
      if (requestKey === 'alerts.request_timeout') {
        feedback.showMessage('alerts.request_timeout', { variant: 'warning' });
        return;
      }
      console.error('Client review send error:', e);
      feedback.showMessage('clientArea.review_send_error');
    } finally {
      reviewSubmitLock.current = false;
      setReviewLoading(false);
    }
  };

  const removeFavorite = async (favoriteId) => {
    if (!clientId || removingFavoriteRef.current) return;
    const favorite = favorites.find((item) => item.id === favoriteId);
    if (!favorite) return;
    try {
      removingFavoriteRef.current = true;
      setRemovingFavoriteId(favoriteId);
      await setFavorite({ type: favorite.type, targetId: favorite.targetId, favorite: false });
      setFavorites(prev => prev.filter(f => f.id !== favoriteId));
      uiAlert('clientArea.favorite_removed', 'success');
    } catch (error) {
      if (isRateLimitError(error)) {
        uiAlert('alerts.rate_limit_exceeded', 'warning');
        return;
      }
      uiAlert('clientArea.favorite_remove_error', 'error');
    } finally {
      removingFavoriteRef.current = false;
      setRemovingFavoriteId(null);
    }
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

  const loadMoreFavorites = async () => {
    if (!clientId || !favoritesHasMore) return;

    const version = favoritesPageVersion.current;
    const isCurrent = () => clientIdRef.current === clientId && version === favoritesPageVersion.current;
    const cursor = favorites.at(-1);
    const retry = () => runPageRequest({
      key: 'favorites',
      isActive: isCurrent,
      setLoadingMore: (loading) => setFavoritesLoadingClient(loading ? clientId : null),
      run: async (signal, isCurrentRequest) => {
        const rows = await fetchFavorites({ clientId, cursor, limit: PAGE_SIZE + 1, signal });
        if (!isCurrentRequest()) return null;
        setFavorites((current) => mergeById(current, getVisiblePageRows(rows)));
        setFavoritesHasMore(getHasMoreRows(rows));
        setFavoritesPageFailure(null);
        return true;
      },
    });

    try {
      await retry();
    } catch {
      if (isCurrent()) setFavoritesPageFailure({ status: 'failed', sequence: Symbol(), retry, isCurrent });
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
    favorites,
    appointmentsHasMore,
    favoritesHasMore,
    appointmentsLoadingMore,
    favoritesLoadingMore,
    favoritesPageFailure,
    removingFavoriteId,
    reviewsByAppointment,
    reviewLoading,
    reviewTarget,
    reviewRating,
    setReviewRating,
    reviewText,
    setReviewText,
    appointmentsByStatus,
    fetchAppointments,
    fetchFavorites,
    applyInitialAppointments,
    applyInitialFavorites,
    clearActivity,
    sections,
    loadSection,
    subscribeRealtime,
    cancelAppointment,
    rebookAppointment,
    openReview,
    submitAppointmentReview,
    removeFavorite,
    loadMoreAppointments,
    loadMoreFavorites,
  };
}
