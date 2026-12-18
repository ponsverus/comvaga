import { supabase } from '../../../shared/api/supabase';
import { withAuthRetry } from '../../../shared/lib/auth/authSession';
import { mapAppointmentRow } from './dashboardAppointmentsApi';

function mapDashboardDayMetrics(d) {
  if (!d) return null;
  return {
    date: d.date,
    total: d.total,
    canceled: d.canceled,
    completed: d.completed,
    revenue: d.revenue,
    revenue_str: d.revenue_str,
    average_ticket: d.average_ticket,
    average_ticket_str: d.average_ticket_str,
    cancellation_rate: d.cancellation_rate,
    cancellation_rate_str: d.cancellation_rate_str,
    completion_rate: d.completion_rate,
    completion_rate_str: d.completion_rate_str,
    by_professional: Array.isArray(d.by_professional)
      ? d.by_professional.map((p) => ({
          name: p.name,
          revenue: p.revenue,
          revenue_str: p.revenue_str,
        }))
      : [],
  };
}

function mapDashboardTopCards(tc) {
  if (!tc) return null;
  return {
    revenue_today: tc.revenue_today
      ? { amount: tc.revenue_today.amount, delta_percent: tc.revenue_today.delta_percent }
      : null,
    appointments_today: tc.appointments_today
      ? { total: tc.appointments_today.total, delta_percent: tc.appointments_today.delta_percent }
      : null,
    professionals: tc.professionals
      ? {
          total: tc.professionals.total,
          active: tc.professionals.active,
          ...(tc.professionals.inactive !== undefined ? { inactive: tc.professionals.inactive } : {}),
          ...(tc.professionals.pending !== undefined ? { pending: tc.professionals.pending } : {}),
        }
      : null,
    services: tc.services
      ? { total: tc.services.total, average_price: tc.services.average_price }
      : null,
  };
}

function mapDashboardPeriodMetrics(p) {
  if (!p) return null;
  return {
    ref_date: p.ref_date,
    period: p.period,
    month: p.month,
    month_label: p.month_label,
    start_date: p.start_date,
    end_date: p.end_date,
    previous_start_date: p.previous_start_date,
    previous_end_date: p.previous_end_date,
    total: p.total,
    canceled: p.canceled,
    completed: p.completed,
    revenue: p.revenue,
    revenue_str: p.revenue_str,
    average_per_appointment: p.average_per_appointment,
    average_per_appointment_str: p.average_per_appointment_str,
    by_professional: Array.isArray(p.by_professional)
      ? p.by_professional.map((item) => ({
          professional_id: item.professional_id,
          name: item.name,
          completed: item.completed,
          revenue: item.revenue,
          revenue_str: item.revenue_str,
          previous_revenue: item.previous_revenue,
          delta_percent: item.delta_percent,
        }))
      : [],
  };
}

function mapDashboardDaySchedule(n) {
  if (!n) return null;
  return {
    date: n.date,
    total_minutes: n.total_minutes,
    available_minutes: n.available_minutes,
    occupied_minutes: n.occupied_minutes,
    idle_minutes: n.idle_minutes,
    total_hours: n.total_hours,
    available_hours: n.available_hours,
    occupied_hours: n.occupied_hours,
    idle_hours: n.idle_hours,
    valid_appointments: n.valid_appointments,
    canceled: n.canceled_appointments,
    reserved_time_percent: n.reserved_time_percent,
    reserved_time_percent_str: n.reserved_time_percent_str,
    by_professional: Array.isArray(n.by_professional)
      ? n.by_professional.map((pp) => ({
          professional_id: pp.professional_id,
          name: pp.name,
          total_minutes: pp.total_minutes,
          available_minutes: pp.available_minutes,
          occupied_minutes: pp.occupied_minutes,
          idle_minutes: pp.idle_minutes,
          total_hours: pp.total_hours,
          available_hours: pp.available_hours,
          occupied_hours: pp.occupied_hours,
          idle_hours: pp.idle_hours,
          valid_appointments: pp.valid_appointments,
          canceled: pp.canceled_appointments,
          reserved_time_percent: pp.reserved_time_percent,
          reserved_time_percent_str: pp.reserved_time_percent_str,
        }))
      : [],
  };
}

function mapDashboardProjectedRevenue(f) {
  if (!f) return null;
  return {
    date: f.date,
    total_appointments: f.total_appointments,
    projected_revenue: f.projected_revenue,
    projected_revenue_str: f.projected_revenue_str,
    average_ticket: f.average_ticket,
    average_ticket_str: f.average_ticket_str,
    by_professional: Array.isArray(f.by_professional)
      ? f.by_professional.map((pp) => ({
          professional_id: pp.professional_id,
          name: pp.name,
          total_appointments: pp.total_appointments,
          projected_revenue: pp.projected_revenue,
          projected_revenue_str: pp.projected_revenue_str,
        }))
      : [],
  };
}

export async function fetchClientsDashboard({
  businessId,
  limit = 50,
  search = null,
  cursor = null,
}) {
  const { data, error } = await withAuthRetry(
    () => supabase.rpc('get_dashboard_clients', {
      p_business_id: businessId,
      p_limit: limit,
      p_search: search,
      p_cursor_latest_date: cursor?.latest_date ?? null,
      p_cursor_latest_start_time: cursor?.latest_start_time ?? null,
      p_cursor_latest_created_at: cursor?.latest_created_at ?? null,
      p_cursor_latest_appointment_id: cursor?.latest_appointment_id ?? null,
      p_cursor_client_id: cursor?.client_id ?? null,
    }),
    7000,
    'dashboard-clients'
  );

  if (error) throw error;
  return (data || []).map((row) => ({
    client_id: row.client_id,
    client_name: row.client_name,
    client_avatar_path: row.client_avatar_path,
    latest_appointment_id: row.latest_appointment_id,
    latest_professional_id: row.latest_professional_id,
    latest_professional_name: row.latest_professional_name,
    latest_date: row.latest_date,
    latest_start_time: row.latest_start_time,
    latest_created_at: row.latest_created_at,
    latest_service_name: row.latest_service_name,
    latest_price: row.latest_price,
  }));
}

export async function fetchDashboardOverview({
  businessId,
  refDateISO,
  revenueDateISO,
  period = '7d',
  professionalId = null,
}) {
  const params = {
    p_business_id: businessId,
    p_ref_date: refDateISO,
    p_revenue_date: revenueDateISO || refDateISO,
    p_period: period || '7d',
  };
  if (professionalId) params.p_professional_id = professionalId;

  const { data, error } = await withAuthRetry(
    () => supabase.rpc('get_dashboard_overview', params),
    7000,
    'dashboard-overview'
  );
  if (error) throw error;
  if (data?.error) throw new Error(String(data.error));

  return {
    todayMetrics: { today: mapDashboardDayMetrics(data?.today) },
    metricsTopCards: mapDashboardTopCards(data?.top_cards),
    metricsDay: { selected_day: mapDashboardDayMetrics(data?.selected_day) },
    periodMetrics: { period: mapDashboardPeriodMetrics(data?.period) },
    nextAppointment: data?.next_appointment ? mapAppointmentRow(data.next_appointment) : null,
  };
}

export async function fetchDashboardDayProjection({ businessId, dateISO, professionalId = null, signal }) {
  const { data, error } = await withAuthRetry(
    () => supabase.rpc('get_dashboard_day_projection', {
      p_business_id: businessId,
      p_date: dateISO,
      p_professional_id: professionalId,
    }),
    7000,
    'dashboard-day-projection',
    signal,
  );
  if (error) throw error;
  if (data?.error) throw new Error(String(data.error));
  const schedule = data?.day_schedule;
  const revenue = data?.projected_revenue_metrics;
  const hasNumbers = (object, fields) => fields.every((field) => typeof object?.[field] === 'number' && Number.isFinite(object[field]));
  if (data?.date !== dateISO || schedule?.date !== dateISO || revenue?.date !== dateISO
    || !hasNumbers(schedule, ['total_minutes', 'idle_minutes', 'occupied_minutes', 'reserved_time_percent', 'valid_appointments', 'canceled_appointments'])
    || !hasNumbers(revenue, ['total_appointments', 'projected_revenue', 'average_ticket'])
    || !Array.isArray(schedule?.by_professional) || !Array.isArray(revenue?.by_professional)) {
    throw new Error('dashboard_day_projection_unconfirmed');
  }
  return {
    dayScheduleMetrics: { day_schedule: mapDashboardDaySchedule(data.day_schedule) },
    projectedRevenueMetrics: { projected_revenue_metrics: mapDashboardProjectedRevenue(data.projected_revenue_metrics) },
  };
}
