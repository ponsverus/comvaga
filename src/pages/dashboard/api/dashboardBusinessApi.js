import { supabase } from '../../../shared/api/supabase';
import { withAuthRetry } from '../../../shared/lib/auth/authSession';
import { invokeProtectedAction } from '../../../shared/api/protectedAction';
import { BUSINESS_SELECT_FIELDS } from '../../../entities/business/businessesApi';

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

export async function deleteBusinessSafely(businessId) {
  const { data, error } = await withAuthRetry(
    () => invokeProtectedAction('delete_business', { p_business_id: businessId }),
    6500,
    'delete-business'
  );
  if (error) throw error;
  return data;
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
