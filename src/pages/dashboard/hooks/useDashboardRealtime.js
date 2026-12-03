import { useCallback, useEffect, useMemo, useRef } from 'react';
import { supabase } from '../../../supabase';

export function useDashboardRealtime({
  activeTab,
  revenueByDate,
  revenueByMonth,
  today,
  business,
  partnerProfessionalId,
  professionals,
  reloadAppointments,
  loadOverview,
  setNotifAppointments,
}) {
  const businessId = business?.id;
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
    businessId: businessId || null,
    partnerProfessionalId,
  });
  useEffect(() => {
    realtimeDashboardContextRef.current = {
      activeTab,
      revenueByDate,
      revenueByMonth,
      today,
      businessId: businessId || null,
      partnerProfessionalId,
    };
  }, [activeTab, revenueByDate, revenueByMonth, today, businessId, partnerProfessionalId]);

  const appointmentProfIdsKey = useMemo(() => professionals.map(p => p.id).sort().join(','), [professionals]);

  const subscribeRealtime = useCallback(() => {
    if (!businessId || !appointmentProfIdsKey || !today) return;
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
      ? `appointments:${businessId}:${partnerProfessionalId}`
      : `appointments:${businessId}`;
    const channelFilter = partnerProfessionalId
      ? `professional_id=eq.${partnerProfessionalId}`
      : `business_id=eq.${businessId}`;
    const channel = supabase.channel(channelName)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'appointments', filter: channelFilter }, (payload) => {
        if (payload?.eventType === 'INSERT') {
          setNotifAppointments(prev => prev + 1);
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
  }, [businessId, appointmentProfIdsKey, today, partnerProfessionalId, setNotifAppointments]);

  return { subscribeRealtime };
}
