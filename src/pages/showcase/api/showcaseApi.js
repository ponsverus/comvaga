import { supabase } from '../../../supabase';
import { withAuthRetry, withPublicAuthRetry } from '../../../utils/authSession';
import { invokeProtectedAction } from '../../../utils/protectedAction';
import { fetchOfficialDatePayload } from '../../../utils/officialDate';
import { mapPublicBusinessProfile } from '../../../utils/publicBusinessPage';
import { mapShowcaseServiceRow } from '../../../utils/services';

export { getPublicUrl } from '../../../utils/storage';

export async function fetchOfficialDate(rpcSequence) {
  const { payload, rpcName } = await fetchOfficialDatePayload(
    rpcSequence,
    (name) => withPublicAuthRetry(() => supabase.rpc(name), 6000, `data-oficial:${name}`)
  );

  return {
    ts: payload?.ts ?? null,
    dow: Number(payload?.dow ?? 0),
    date: String(payload.date),
    source: payload?.source || rpcName,
    minutes: Number(payload?.minutes ?? 0),
  };
}

function mapShowcaseAvailabilityRow(row) {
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

function mapShowcaseProfessionalRow(row) {
  return {
    id: row.id,
    business_id: row.business_id,
    name: row.name,
    occupation: row.occupation,
    years_experience: row.years_experience,
    availability: Array.isArray(row.availability) ? row.availability.map(mapShowcaseAvailabilityRow) : [],
    avatar_path: row.avatar_path,
    status: row.status,
    status_label: row.status_label,
    status_key: row.status_key,
    created_at: row.created_at,
  };
}

export async function fetchShowcaseBusinessBySlug(slug) {
  const { data, error } = await withPublicAuthRetry(
    () => supabase.rpc('get_public_business_profile', { p_slug: slug }),
    7000,
    'negocio'
  );
  if (error) throw error;
  return mapPublicBusinessProfile(data);
}

export async function fetchShowcaseProfessionals(businessId) {
  const { data, error } = await withPublicAuthRetry(
    () => supabase.rpc('get_showcase_professionals', { p_business_id: businessId }),
    7000,
    'profissionais'
  );
  if (error) throw error;
  return (data || []).map(mapShowcaseProfessionalRow);
}

export async function fetchBusinessBookingAvailability(businessId) {
  const { data, error } = await withPublicAuthRetry(
    () => supabase.rpc('get_business_booking_availability', { p_business_id: businessId }),
    7000,
    'booking-availability'
  );
  if (error) throw error;
  return data || null;
}

export async function fetchShowcaseServicesPage(professionalId, { limit = 4, cursor = null } = {}) {
  if (!professionalId) return { rows: [], totalCount: 0 };
  const { data, error } = await withPublicAuthRetry(
    () => supabase.rpc('get_showcase_services_page', {
      p_professional_id: professionalId,
      p_limit: Math.max(1, Number(limit) || 1),
      p_cursor_effective_price: cursor?.effective_price ?? null,
      p_cursor_name: cursor?.name ?? null,
      p_cursor_id: cursor?.id ?? null,
    }),
    7000,
    'entregas-vitrine'
  );
  if (error) throw error;
  return {
    rows: (data || []).map((row) => mapShowcaseServiceRow(row, { includeTotalCount: false })),
    totalCount: Number(data?.[0]?.total_count || 0),
  };
}

export async function fetchShowcaseServicesFirstPages(businessId, professionalIds, { limit = 4 } = {}) {
  const ids = Array.isArray(professionalIds) ? professionalIds.filter(Boolean) : [];
  if (!businessId || !ids.length) return [];

  const { data, error } = await withPublicAuthRetry(
    () => supabase.rpc('get_showcase_services_initial_pages', {
      p_business_id: businessId,
      p_professional_ids: ids,
      p_limit: Math.max(1, Number(limit) || 1),
    }),
    7000,
    'entregas-vitrine-first-pages'
  );
  if (error) throw error;
  return (data || []).map((row) => mapShowcaseServiceRow(row));
}

export async function fetchShowcaseServiceById({ serviceId, professionalId }) {
  if (!serviceId || !professionalId) return null;
  const { data: service, error } = await withPublicAuthRetry(
    () => supabase
      .from('services')
      .select('id, business_id, professional_id, name, duration_minutes, price, offer_price, is_active')
      .eq('id', serviceId)
      .eq('professional_id', professionalId)
      .eq('is_active', true)
      .is('deleted_at', null)
      .is('deletion_reason', null)
      .maybeSingle(),
    7000,
    'entrega-vitrine-id'
  );
  if (error) throw error;
  if (!service) return null;
  const data = {
    id: service.id,
    business_id: service.business_id,
    professional_id: service.professional_id,
    name: service.name,
    duration_minutes: service.duration_minutes,
    price: service.price,
    offer_price: service.offer_price,
    is_active: service.is_active,
  };
  const price = Number(data.price ?? 0);
  const offerPrice = Number(data.offer_price ?? 0);
  const hasDiscount = Number.isFinite(offerPrice) && offerPrice > 0 && offerPrice < price;
  return {
    ...data,
    effective_price: hasDiscount ? offerPrice : price,
  };
}

export async function fetchShowcaseGallery(businessId, { limit = null, cursor = null } = {}) {
  const { data, error } = await withPublicAuthRetry(
    () => supabase.rpc('get_gallery_images', {
      p_business_id: businessId,
      p_limit: limit == null ? null : Math.max(1, Number(limit) || 1),
      p_cursor_sort_order: cursor?.sort_order ?? null,
      p_cursor_created_at: cursor?.created_at ?? null,
      p_cursor_id: cursor?.id ?? null,
    }),
    7000,
    'galerias'
  );
  if (error) throw error;
  return data || [];
}

export async function fetchShowcaseReviews(businessId, { limit = null, cursor = null } = {}) {
  const params = { p_business_id: businessId };
  if (limit != null) params.p_limit = Math.max(1, Number(limit) || 1);
  if (cursor?.id) {
    params.p_cursor_created_at = cursor.created_at ?? null;
    params.p_cursor_id = cursor.id;
  }

  const { data, error } = await withPublicAuthRetry(
    () => supabase.rpc('get_showcase_reviews', params),
    7000,
    'depoimentos'
  );
  if (error) throw error;
  return (data || []).map((review) => ({
    id: review.id,
    professional_id: review.professional_id,
    rating: review.rating,
    comment: review.comment,
    created_at: review.created_at,
    users: review.client_name
      ? { name: review.client_name, avatar_path: review.client_avatar_path, type: review.client_type }
      : null,
    professionals: review.professional_name ? { name: review.professional_name } : null,
    service_name: review.service_name || null,
    appointment_date: review.booking_date || null,
  }));
}

export async function fetchBusinessFavorite({ clientId, businessId }) {
  const { data, error } = await withAuthRetry(
    () => supabase
      .from('favorites')
      .select('id')
      .eq('client_id', clientId)
      .eq('favorite_type', 'business')
      .eq('business_id', businessId)
      .maybeSingle(),
    6000,
    'favorito'
  );
  if (error) throw error;
  return !!data;
}

export async function fetchCurrentClientId() {
  const { data, error } = await withAuthRetry(
    () => supabase.rpc('get_current_client_id'),
    6000,
    'cliente-atual'
  );
  if (error) throw error;
  return data || null;
}

export async function addBusinessFavorite({ clientId, businessId }) {
  const { error } = await withAuthRetry(
    () => supabase
      .from('favorites')
      .insert({ client_id: clientId, favorite_type: 'business', business_id: businessId, professional_id: null }),
    6000,
    'favorito-insert'
  );
  if (error) throw error;
}

export async function removeBusinessFavorite({ clientId, businessId }) {
  const { error } = await withAuthRetry(
    () => supabase
      .from('favorites')
      .delete()
      .eq('client_id', clientId)
      .eq('favorite_type', 'business')
      .eq('business_id', businessId),
    6000,
    'favorito-delete'
  );
  if (error) throw error;
}

export async function createBusinessReview({ businessId, rating, comment }) {
  const { error } = await withAuthRetry(
    () => invokeProtectedAction('create_business_review', {
      p_business_id: businessId,
      p_rating: rating,
      p_comment: comment ?? null,
    }),
    7000,
    'enviar-depoimento'
  );
  if (error) throw error;
}
