import { supabase } from '../../shared/api/supabase';
import { withAuthRetry } from '../../shared/lib/auth/authSession';

export const BUSINESS_SELECT_FIELDS = [
  'id',
  'owner_id',
  'name',
  'slug',
  'about',
  'phone',
  'business_type',
  'instagram',
  'facebook',
  'created_at',
  'logo_path',
  'theme',
  'zip_code',
  'street',
  'number',
  'complement',
  'neighborhood',
  'city',
  'state',
  'meta_title',
  'meta_description',
  'announcement',
].join(', ');

export async function fetchOwnerBusinessCount(ownerId) {
  const { count, error } = await withAuthRetry(
    () => supabase
      .from('businesses')
      .select('id', { count: 'exact', head: true })
      .eq('owner_id', ownerId),
    6000,
    'business-count'
  );

  if (error) throw error;
  return Number(count || 0);
}

export async function setBusinessPlan(businessId, planCode, requestLabel = 'set-plan') {
  const { data, error } = await withAuthRetry(
    () => supabase.rpc('set_business_plan', {
      p_business_id: businessId,
      p_plan_code: planCode,
    }),
    6500,
    requestLabel
  );
  if (error) throw error;
  return data || null;
}
