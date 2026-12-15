import { useCallback, useEffect, useRef } from 'react';
import { supabase } from '../../../shared/api/supabase';

const REFRESH_DELAY_MS = 1200;

export function useDashboardRealtime({
  activeTab,
  businessId,
  today,
  partnerProfessionalId,
  hasProfessionals,
  refreshAppointments,
  refreshOverview,
  setNotifAppointments,
}) {
  const subscriptionRef = useRef(null);
  const controlsRef = useRef(null);
  const dateReady = Boolean(today);

  useEffect(() => {
    controlsRef.current = { activeTab, refreshAppointments, refreshOverview };
  }, [activeTab, refreshAppointments, refreshOverview]);

  const refreshPending = useCallback(function refresh(scope) {
    const isActive = () => subscriptionRef.current === scope;
    if (!isActive()) return;

    const { activeTab, refreshAppointments, refreshOverview } = controlsRef.current;
    const { pending, running } = scope;

    const run = async (name, keys, load) => {
      if (running.has(name)) return;
      const requested = keys.filter(key => pending.delete(key));
      if (!requested.length) return;
      running.add(name);

      let succeeded = false;
      try {
        succeeded = (await load({ isActive })) !== false;
      } catch {
        // Keep the refresh pending for the next event or tab change.
      } finally {
        running.delete(name);
        const changedWhileLoading = keys.some(key => pending.has(key));
        if (!succeeded) requested.forEach(key => pending.add(key));
        if (scope.timer === null && changedWhileLoading) {
          refresh(scope);
        }
      }
    };

    if (activeTab === 'appointments') {
      void run('appointments', ['appointments'], refreshAppointments);
    }
    if (activeTab === 'overview' || pending.has('topCards')) {
      void run('overview', ['overview', 'topCards'], refreshOverview);
    }
  }, []);

  useEffect(() => {
    if (!businessId || !hasProfessionals || !dateReady) return;
    const scope = { pending: new Set(), running: new Set(), timer: null, recoverOnSubscribe: false, today: null };
    subscriptionRef.current = scope;
    const scheduleRefresh = () => {
      window.clearTimeout(scope.timer);
      scope.timer = window.setTimeout(() => {
        scope.timer = null;
        refreshPending(scope);
      }, REFRESH_DELAY_MS);
    };
    const channelName = partnerProfessionalId
      ? `appointments:${businessId}:${partnerProfessionalId}`
      : `appointments:${businessId}`;
    const channelFilter = partnerProfessionalId
      ? `professional_id=eq.${partnerProfessionalId}`
      : `business_id=eq.${businessId}`;
    const channel = supabase.channel(channelName)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'appointments', filter: channelFilter }, (payload) => {
        if (subscriptionRef.current !== scope) return;

        const { today, yesterday } = scope;
        const isInsert = payload?.eventType === 'INSERT';
        const date = payload?.new?.date;
        if (isInsert) setNotifAppointments(count => count + 1);
        if (!isInsert || !date || date >= today) scope.pending.add('appointments');
        scope.pending.add('overview');
        // UPDATE and DELETE may omit the previous date in the Realtime payload.
        if (!isInsert || !date || (date >= yesterday && date <= today)) {
          scope.pending.add('topCards');
        }

        scheduleRefresh();
      }).subscribe((status) => {
        if (subscriptionRef.current !== scope) return;
        if (status === 'SUBSCRIBED' && scope.recoverOnSubscribe) {
          scope.pending.add('appointments');
          scope.pending.add('overview');
          scope.pending.add('topCards');
          scheduleRefresh();
        }
        scope.recoverOnSubscribe = true;
      });

    return () => {
      subscriptionRef.current = null;
      window.clearTimeout(scope.timer);
      supabase.removeChannel(channel);
    };
  }, [businessId, hasProfessionals, dateReady, partnerProfessionalId, refreshPending, setNotifAppointments]);

  useEffect(() => {
    const scope = subscriptionRef.current;
    if (!scope || !today) return;
    const previousDay = new Date(`${today}T00:00:00Z`);
    previousDay.setUTCDate(previousDay.getUTCDate() - 1);
    if (scope.today && scope.today !== today) scope.pending.add('appointments');
    scope.today = today;
    scope.yesterday = previousDay.toISOString().slice(0, 10);
    if (scope.timer === null) refreshPending(scope);
  }, [today, businessId, hasProfessionals, partnerProfessionalId, refreshPending]);

  useEffect(() => {
    const scope = subscriptionRef.current;
    if (scope && scope.timer === null) refreshPending(scope);
  }, [activeTab, refreshPending]);
}
