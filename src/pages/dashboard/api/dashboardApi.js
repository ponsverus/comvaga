import { supabase } from '../../../supabase';
import { withAuthRetry } from '../../../utils/authSession';
import { invokeProtectedAction } from '../../../utils/protectedAction';
import { fetchOfficialDatePayload } from '../../../utils/officialDate';
import { SERVICES_PAGE_SIZE } from '../../../utils/services';
import { BUSINESS_SELECT_FIELDS } from '../../../api/businessesApi';
export { getPublicUrl } from '../../../utils/storage';

function isAdminExcludedProfessional(row) {
  return row?.status === 'deleted';
}

function getClientPhone(row) {
  return String(row?.client_phone ?? '').trim();
}

function newStableRowId() {
  return globalThis.crypto.randomUUID();
}

async function insertWithStableId(table, payload, ms, label) {
  const stablePayload = { id: payload.id || newStableRowId(), ...payload };
  const { error } = await withAuthRetry(
    () => supabase.from(table).insert([stablePayload]),
    ms,
    label
  );

  if (!error) return stablePayload.id;

  if (error.code === '23505') {
    const { data: existing, error: lookupError } = await withAuthRetry(
      () => supabase.from(table).select('id').eq('id', stablePayload.id).maybeSingle(),
      ms,
      `${label}:confirm`
    );
    if (!lookupError && existing?.id === stablePayload.id) return stablePayload.id;
  }

  throw error;
}

async function normalizeFunctionError(error) {
  if (!error) return error;

  const response = error.context;
  if (!response || typeof response.clone !== 'function') return error;

  let payload = null;
  try {
    payload = await response.clone().json();
  } catch {
    try {
      const text = await response.clone().text();
      payload = text ? { error: text } : null;
    } catch {
      payload = null;
    }
  }

  const message = payload?.error || payload?.message || error.message;
  const nextError = new Error(String(message || 'edge_function_error'));
  nextError.name = error.name;
  nextError.code = payload?.code || error.code;
  nextError.details = payload?.details || error.details;
  nextError.hint = payload?.hint || error.hint;
  nextError.status = response.status || error.status;
  nextError.context = response;
  nextError.payload = payload;
  return nextError;
}


function mapDashboardAvailabilityRow(row) {
  return {
    id: row.id,
    day_of_week: row.day_of_week,
    is_active: row.is_active,
    start_time: row.start_time,
    end_time: row.end_time,
    break_start_time: row.break_start_time,
    break_end_time: row.break_end_time,
  };
}

function mapAvailabilityToDb(row) {
  return {
    day_of_week: row.day_of_week,
    is_active: row.is_active,
    start_time: row.start_time,
    end_time: row.end_time,
    break_start_time: row.break_start_time,
    break_end_time: row.break_end_time,
  };
}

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

function mapDashboardNextDaySchedule(n) {
  if (!n) return null;
  return {
    ref_date: n.ref_date,
    tomorrow_date: n.tomorrow_date,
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

function mapDashboardFutureBookings(f) {
  if (!f) return null;
  return {
    ref_date: f.ref_date,
    tomorrow_date: f.tomorrow_date,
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

export function mapAppointmentRow(a) {
  const profId = a?.prof_id ?? a?.professional_id ?? null;
  const professionalName = a?.professional_name ?? null;
  const finalPrice = a?.final_price ?? null;

  return {
    id: a?.id ?? null,
    business_id: a?.business_id ?? null,
    professional_id: a?.professional_id ?? null,
    client_id: a?.client_id ?? null,
    service_id: a?.service_id ?? null,
    date: a?.date ?? null,
    start_time: a?.start_time ?? null,
    end_time: a?.end_time ?? null,
    status: a?.status ?? null,
    created_at: a?.created_at ?? null,
    canceled_at: a?.canceled_at ?? null,
    completed_at: a?.completed_at ?? null,
    final_price: finalPrice,
    updated_at: a?.updated_at ?? null,
    reminder_sent: a?.reminder_sent ?? null,
    services: {
      name: a?.service_name ?? null,
      price: a?.service_price ?? null,
      offer_price: a?.service_offer_price ?? null,
    },
    professionals: {
      id: profId,
      name: professionalName,
    },
    client: {
      id: a?.client_id ?? null,
      name: a?.client_name ?? null,
      phone: getClientPhone(a),
      avatar_path: a?.client_avatar_path ?? null,
      type: a?.client_type ?? null,
    },
  };
}

export async function fetchOfficialDate(rpcNames) {
  const { payload, rpcName } = await fetchOfficialDatePayload(
    rpcNames,
    (name) => withAuthRetry(() => supabase.rpc(name), 6000, `official-date:${name}`)
  );

  return {
    ...payload,
    source: payload?.source || rpcName,
  };
}

export async function fetchBusinessById(businessId) {
  const { data, error } = await withAuthRetry(
    () => supabase
      .from('businesses')
      .select(BUSINESS_SELECT_FIELDS)
      .eq('id', businessId)
      .maybeSingle(),
    6000,
    'business-by-id'
  );

  if (error) throw error;
  return data ?? null;
}

export async function fetchOwnerBusiness(ownerId) {
  const { data, error } = await withAuthRetry(
    () => supabase
      .from('businesses')
      .select(BUSINESS_SELECT_FIELDS)
      .eq('owner_id', ownerId)
      .maybeSingle(),
    6000,
    'business-owner'
  );

  if (error) throw error;
  return data ?? null;
}

export async function fetchBillingPlans() {
  const { data, error } = await withAuthRetry(
    () => supabase
      .from('billing_plans')
      .select('code, name, price_cents, currency, max_professionals, trial_days, grace_days, sort_order')
      .eq('active', true)
      .order('sort_order', { ascending: true }),
    6000,
    'billing-plans'
  );

  if (error) throw error;
  return data || [];
}

export async function fetchBusinessBillingStatus(businessId) {
  const { data, error } = await withAuthRetry(
    () => supabase.rpc('get_business_billing_status', {
      p_business_id: businessId,
    }),
    6000,
    'billing-status'
  );
  if (error) throw error;
  return data || null;
}

export async function createAsaasCheckout(businessId, planCode) {
  const { data, error } = await withAuthRetry(
    () => supabase.functions.invoke('asaas-create-checkout', {
      body: {
        business_id: businessId,
        plan_code: planCode,
      },
    }),
    25000,
    'asaas-checkout'
  );

  if (error) throw await normalizeFunctionError(error);
  if (!data?.checkout_url && !data?.billing_status) throw new Error('checkout_url_missing');
  return data;
}

export async function reactivateAsaasSubscription(businessId) {
  const { data, error } = await withAuthRetry(
    () => supabase.functions.invoke('asaas-reactivate-subscription', {
      body: { business_id: businessId },
    }),
    40000,
    'asaas-reactivate-subscription'
  );
  if (error) throw await normalizeFunctionError(error);
  if (!data?.billing_status) throw new Error('billing_status_missing');
  return data;
}

export async function cancelAsaasSubscription(businessId) {
  const { data, error } = await withAuthRetry(
    () => supabase.functions.invoke('asaas-cancel-subscription', {
      body: {
        business_id: businessId,
      },
    }),
    40000,
    'asaas-cancel-subscription'
  );

  if (error) throw await normalizeFunctionError(error);
  if (!data?.billing_status) throw new Error('billing_status_missing');
  return data;
}
export async function cancelAsaasPlanDowngrade(businessId) {
  const { data, error } = await withAuthRetry(
    () => supabase.functions.invoke('asaas-cancel-downgrade', {
      body: {
        business_id: businessId,
      },
    }),
    25000,
    'asaas-cancel-downgrade'
  );

  if (error) throw await normalizeFunctionError(error);
  if (!data?.billing_status) throw new Error('billing_status_missing');
  return data;
}

export async function cancelAsaasCheckout(businessId) {
  const { data, error } = await withAuthRetry(
    () => supabase.functions.invoke('asaas-cancel-checkout', {
      body: {
        business_id: businessId,
      },
    }),
    25000,
    'asaas-cancel-checkout'
  );

  if (error) throw await normalizeFunctionError(error);
  if (!data?.billing_status) throw new Error('billing_status_missing');
  return data;
}

export async function recoverAsaasSubscriptionPayment(businessId) {
  const { data, error } = await withAuthRetry(
    () => supabase.functions.invoke('asaas-recover-subscription-payment', {
      body: { business_id: businessId },
    }),
    12000,
    'asaas-subscription-payment-recovery'
  );

  if (error) throw await normalizeFunctionError(error);
  if (!data?.invoice_url) throw new Error('subscription_invoice_url_missing');
  return data;
}
export async function fetchPartnerBusinessIds(userId) {
  const { data, error } = await withAuthRetry(
    () => supabase
      .from('professionals')
      .select('business_id, created_at')
      .eq('user_id', userId)
      .eq('status', 'active')
      .order('created_at', { ascending: false }),
    6000,
    'partner-businesses'
  );

  if (error) throw error;
  return [...new Set((data || []).map((item) => item.business_id).filter(Boolean))];
}

export async function fetchGallery(businessId, { limit = null, cursor = null } = {}) {
  const buildGalleryQuery = () => {
    let query = supabase
      .from('galleries')
      .select('id, path, sort_order, created_at')
      .eq('business_id', businessId)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true })
      .order('id', { ascending: true });

    if (cursor?.id) {
      const sort_order = Number(cursor.sort_order ?? 0);
      query = query.or(
        `sort_order.gt.${sort_order},and(sort_order.eq.${sort_order},created_at.gt.${cursor.created_at}),and(sort_order.eq.${sort_order},created_at.eq.${cursor.created_at},id.gt.${cursor.id})`
      );
    }

    if (limit != null) query = query.limit(Math.max(1, Number(limit) || 1));

    return query;
  };

  const { data, error } = await withAuthRetry(() => buildGalleryQuery(), 6000, 'dashboard-gallery');

  return { data: data || [], error };
}

export async function fetchProfessionalsWithStatus(businessId) {
  const { data, error } = await withAuthRetry(
    () => supabase.rpc('get_professionals_with_status', { p_business_id: businessId }),
    6000,
    'professionals-with-status'
  );
  if (error) throw error;
  return (data || [])
    .map((row) => ({
      id: row.id,
      business_id: row.business_id,
      name: row.name,
      occupation: row.occupation,
      years_experience: row.years_experience,
      availability: Array.isArray(row.availability) ? row.availability.map(mapDashboardAvailabilityRow) : [],
      status: row.status,
      inactive_reason: row.inactive_reason,
      created_at: row.created_at,
      user_id: row.user_id,
      status_label: row.status_label,
      status_key: row.status_key,
    }))
    .filter((row) => !isAdminExcludedProfessional(row));
}

export async function fetchTeamProfessionals(businessId) {
  const { data, error } = await withAuthRetry(
    () => supabase.rpc('get_dashboard_team_professionals', { p_business_id: businessId }),
    6000,
    'team-professionals'
  );
  if (error) throw error;
  return (data || []).map((row) => ({
    id: row.id,
    business_id: row.business_id,
    name: row.name,
    occupation: row.occupation,
    years_experience: row.years_experience,
    availability: Array.isArray(row.availability) ? row.availability.map(mapDashboardAvailabilityRow) : [],
    status: row.status,
    created_at: row.created_at,
    status_label: row.status_label,
    status_key: row.status_key,
    total_services: row.total_services,
  }));
}

export async function deletePartnerProfessional(professionalId) {
  const { data, error } = await withAuthRetry(
    () => invokeProtectedAction('delete_partner_professional', { p_professional_id: professionalId }),
    6500,
    'delete-partner-professional'
  );
  if (error) throw error;
  return data;
}

export async function deleteBusinessSafely(businessId) {
  const { data, error } = await withAuthRetry(
    () => invokeProtectedAction('delete_business', { p_business_id: businessId }),
    6500,
    'delete-business'
  );
  if (error) throw error;
  return data;
}

export async function deleteServiceSafely(serviceId) {
  const { data, error } = await withAuthRetry(
    () => invokeProtectedAction('delete_service', { p_service_id: serviceId }),
    6500,
    'delete-service'
  );
  if (error) throw error;
  return data;
}

export async function deactivateService(serviceId) {
  const { data, error } = await withAuthRetry(
    () => invokeProtectedAction('deactivate_service', { p_service_id: serviceId }),
    6500,
    'deactivate-service'
  );
  if (error) throw error;
  return data;
}

export async function activateService(serviceId) {
  const { data, error } = await withAuthRetry(
    () => invokeProtectedAction('activate_service', { p_service_id: serviceId }),
    6500,
    'activate-service'
  );
  if (error) throw error;
  return data;
}

export async function aprovarPartnerProfessional(professionalId, businessId) {
  const { data, error } = await withAuthRetry(
    () => invokeProtectedAction('approve_partner_professional', {
      p_professional_id: professionalId,
      p_business_id: businessId,
    }),
    6500,
    'approve-partner-professional'
  );
  if (error) throw error;
  return data;
}

export async function completeAppointmentProfessional(appointmentId) {
  const { data, error } = await withAuthRetry(
    () => invokeProtectedAction('complete_professional_booking', { p_appointment_id: appointmentId }),
    6500,
    'complete-professional-booking'
  );
  if (error) throw error;
  return data;
}

export async function cancelProfessionalAppointment(appointmentId) {
  const { data, error } = await withAuthRetry(
    () => invokeProtectedAction('cancel_professional_booking', { p_appointment_id: appointmentId }),
    6500,
    'cancel-professional-booking'
  );
  if (error) throw error;
  return data;
}

export async function fetchServicesPage({
  businessId,
  professionalId,
  limit = SERVICES_PAGE_SIZE,
  cursor = null,
}) {
  if (!businessId || !professionalId) return { rows: [], totalCount: 0 };
  const { data, error } = await withAuthRetry(
    () => supabase.rpc('get_dashboard_services_page', {
      p_business_id: businessId,
      p_professional_id: professionalId,
      p_limit: Math.max(1, Number(limit) || 1),
      p_cursor_is_active: cursor?.is_active ?? null,
      p_cursor_price: cursor?.price ?? null,
      p_cursor_id: cursor?.id ?? null,
    }),
    7000,
    'dashboard-services-page'
  );

  if (error) throw error;
  const rows = (data || []).map((item) => ({
    id: item.id,
    business_id: item.business_id,
    professional_id: item.professional_id,
    name: item.name,
    duration_minutes: item.duration_minutes,
    price: item.price,
    offer_price: item.offer_price,
    is_active: item.is_active,
    created_at: item.created_at,
    professionals: { id: item.prof_id ?? item.professional_id, name: item.professional_name },
  }));
  return {
    rows,
    totalCount: Number(data?.[0]?.total_count || 0),
  };
}

export async function fetchServicesFirstPages({
  businessId,
  professionalIds,
  limit = SERVICES_PAGE_SIZE,
}) {
  const ids = Array.isArray(professionalIds) ? professionalIds.filter(Boolean) : [];
  if (!businessId || !ids.length) return [];

  const { data, error } = await withAuthRetry(
    () => supabase.rpc('get_dashboard_services_initial_pages', {
      p_business_id: businessId,
      p_professional_ids: ids,
      p_limit: Math.max(1, Number(limit) || 1),
    }),
    7000,
    'dashboard-services-first-pages'
  );

  if (error) throw error;
  return (data || []).map((item) => ({
    id: item.id,
    business_id: item.business_id,
    professional_id: item.professional_id,
    name: item.name,
    duration_minutes: item.duration_minutes,
    price: item.price,
    offer_price: item.offer_price,
    is_active: item.is_active,
    created_at: item.created_at,
    professionals: { id: item.prof_id ?? item.professional_id, name: item.professional_name },
    total_count: item.total_count,
  }));
}

export async function fetchAppointmentsBusiness({
  businessId,
  professionalIds,
  startDate,
  endDate = null,
  limit = null,
  cursor = null,
}) {
  const { data, error } = await withAuthRetry(
    () => supabase.rpc('get_business_bookings', {
      p_business_id: businessId,
      p_professional_ids: professionalIds,
      p_start_date: startDate,
      p_end_date: endDate,
      p_limit: limit,
      p_cursor_date: cursor?.date ?? null,
      p_cursor_start_time: cursor?.start_time ?? null,
      p_cursor_id: cursor?.id ?? null,
    }),
    7000,
    'business-bookings'
  );

  if (error) throw error;
  return (data || []).map(mapAppointmentRow);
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
    metricsPeriodoData: { period: mapDashboardPeriodMetrics(data?.period) },
    nextDayScheduleMetrics: { next_day_schedule: mapDashboardNextDaySchedule(data?.next_day_schedule) },
    metricsFutureBookings: { future_bookings: mapDashboardFutureBookings(data?.future_bookings) },
    nextAppointment: data?.next_appointment ? mapAppointmentRow(data.next_appointment) : null,
  };
}

export async function fetchUserName(userId) {
  const { data, error } = await withAuthRetry(
    () => supabase
      .from('users')
      .select('name')
      .eq('id', userId)
      .maybeSingle(),
    6000,
    'user-name'
  );
  if (error) throw error;
  return data || null;
}

export async function insertProfessional(payload) {
  return insertWithStableId('professionals', payload, 6000, 'professional-insert');
}

export async function updateBusinessLogo(businessId, ownerId, logoPatch) {
  const { data, error } = await withAuthRetry(
    () => supabase.from('businesses').update(logoPatch).eq('id', businessId).eq('owner_id', ownerId).select('id').maybeSingle(),
    6000,
    'business-logo-update'
  );
  if (error) throw error;
  if (!data?.id) throw new Error('logo_path_update_missing_business');
}

export async function updateBusinessInfo(businessId, ownerId, payload) {
  const { error } = await withAuthRetry(
    () => supabase.from('businesses').update(payload).eq('id', businessId).eq('owner_id', ownerId),
    6000,
    'business-info-update'
  );
  if (error) throw error;
}

export async function updateBusinessTheme(businessId, ownerId, theme) {
  const { data, error } = await withAuthRetry(
    () => supabase.from('businesses').update({ theme: theme }).eq('id', businessId).eq('owner_id', ownerId).select('theme').single(),
    6000,
    'business-theme-update'
  );
  if (error) throw error;
  return data.theme;
}

export async function insertGalleryItem(businessId, path) {
  return insertWithStableId('galleries', { business_id: businessId, path }, 6000, 'gallery-insert');
}

export async function enqueueGalleryOrphanDelete(businessId, path) {
  const { error } = await withAuthRetry(
    () => supabase.rpc('enqueue_gallery_orphan_storage_delete', {
      p_business_id: businessId,
      p_path: path,
    }),
    6000,
    'gallery-enqueue-orphan-delete'
  );
  if (error) throw error;
}

export async function deleteGalleryItem(itemId) {
  const { error } = await withAuthRetry(
    () => supabase.from('galleries').delete().eq('id', itemId),
    6000,
    'gallery-delete'
  );
  if (error) throw error;
}

export async function insertService(payload) {
  const { error } = await withAuthRetry(
    () => supabase.from('services').insert([payload]),
    6000,
    'service-insert'
  );
  if (error) throw error;
}

export async function updateServiceById(serviceId, businessId, payload) {
  const { error } = await withAuthRetry(
    () => supabase.from('services').update(payload).eq('id', serviceId).eq('business_id', businessId),
    6000,
    'service-update'
  );
  if (error) throw error;
}

export async function updateProfessionalStatus(professionalId, businessId, status) {
  const { error } = await withAuthRetry(
    () => supabase
      .from('professionals')
      .update({ status })
      .eq('id', professionalId)
      .eq('business_id', businessId),
    6000,
    'professional-status-update'
  );
  if (error) throw error;
}

export async function updateProfessionalWithAvailability(professionalId, payload) {
  const { error } = await withAuthRetry(
    () => supabase.rpc('update_professional_with_availability', {
      p_professional_id: professionalId,
      p_name: payload.name,
      p_occupation: payload.occupation,
      p_years_experience: payload.years_experience,
      p_availability: Array.isArray(payload.availability) ? payload.availability.map(mapAvailabilityToDb) : payload.availability,
    }),
    6500,
    'update-professional-schedule'
  );
  if (error) throw error;
}
