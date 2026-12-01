import { useCallback, useEffect, useMemo, useRef } from 'react';
import { supabase } from '../../../supabase';
import { normalizeStatus } from '../utils';

export function useDashboardRealtime({
  activeTab,
  revenueByDate,
  revenueByMonth,
  today,
  business,
  partnerProfessionalId,
  appointments,
  professionals,
  reloadAppointments,
  loadOverview,
  setNotifAppointments,
}) {
  const reloadAppointmentsRef = useRef(reloadAppointments);
  useEffect(() => { reloadAppointmentsRef.current = reloadAppointments; }, [reloadAppointments]);

  const loadOverviewRef = useRef(loadOverview);
  useEffect(() => { loadOverviewRef.current = loadOverview; }, [loadOverview]);

  const realtimeRefreshTimerRef = useRef(null);
  const realtimeDashboardContextRef = useRef({
    activeTab,
    revenueByDate,
    revenueByMonth,
    today,
    businessId: business?.id || null,
    partnerProfessionalId,
  });
  useEffect(() => {
    realtimeDashboardContextRef.current = {
      activeTab,
      revenueByDate,
      revenueByMonth,
      today,
      businessId: business?.id || null,
      partnerProfessionalId,
    };
  }, [activeTab, revenueByDate, revenueByMonth, today, business?.id, partnerProfessionalId]);

  const appointmentsStatusRef = useRef(new Map());
  useEffect(() => {
    appointmentsStatusRef.current = new Map(
      appointments
        .filter((ag) => ag?.id)
        .map((ag) => [ag.id, normalizeStatus(ag.status)])
    );
  }, [appointments]);

  const appointmentProfIdsKey = useMemo(() => professionals.map(p => p.id).sort().join(','), [professionals]);

  const subscribeRealtime = useCallback(() => {
    if (!business?.id || !appointmentProfIdsKey || !today) return;
    const scheduleDashboardRefresh = () => {
      if (realtimeRefreshTimerRef.current) {
        window.clearTimeout(realtimeRefreshTimerRef.current);
      }

      realtimeRefreshTimerRef.current = window.setTimeout(() => {
        const ctx = realtimeDashboardContextRef.current;
        if (!ctx.businessId || !ctx.today) return;

        Promise.resolve(reloadAppointmentsRef.current()).catch(() => {});
        Promise.resolve(loadOverviewRef.current(
          ctx.businessId,
          ctx.today,
          ctx.revenueByDate || ctx.today,
          ctx.revenueByMonth,
          ctx.partnerProfessionalId,
          { silent: true }
        )).catch(() => {});

        realtimeRefreshTimerRef.current = null;
      }, 1200);
    };

    const channelName = partnerProfessionalId
      ? `appointments:${business.id}:${partnerProfessionalId}`
      : `appointments:${business.id}`;
    const channelFilter = partnerProfessionalId
      ? `professional_id=eq.${partnerProfessionalId}`
      : `business_id=eq.${business.id}`;
    const channel = supabase.channel(channelName)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'appointments', filter: channelFilter }, (payload) => {
        const ev = payload?.eventType;
        const novo = payload?.new;
        if (ev === 'INSERT') {
          if (novo?.id) appointmentsStatusRef.current.set(novo.id, normalizeStatus(novo.status));
          setNotifAppointments(prev => prev + 1);
        }
        if (ev === 'UPDATE') {
          if (novo?.id) appointmentsStatusRef.current.set(novo.id, normalizeStatus(novo.status));
        }
        scheduleDashboardRefresh();
      }).subscribe();
    return () => {
      if (realtimeRefreshTimerRef.current) {
        window.clearTimeout(realtimeRefreshTimerRef.current);
        realtimeRefreshTimerRef.current = null;
      }
      supabase.removeChannel(channel);
    };
  }, [business?.id, appointmentProfIdsKey, today, partnerProfessionalId, setNotifAppointments]);

  return { subscribeRealtime };
}
