import { supabase } from '../../../shared/api/supabase';
import { withAuthRetry } from '../../../shared/lib/auth/authSession';
import { invokeProtectedAction } from '../../../shared/api/protectedAction';
import { SERVICES_PAGE_SIZE } from '../../../entities/service/servicePages';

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

export async function fetchServicesPage({
  businessId,
  professionalId,
  limit = SERVICES_PAGE_SIZE,
  cursor = null,
  signal,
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
    'dashboard-services-page',
    signal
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
