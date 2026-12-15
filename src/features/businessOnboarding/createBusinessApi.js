import { supabase } from '../../shared/api/supabase';
import { withAuthRetry } from '../../shared/lib/auth/authSession';
import { normalizeBusinessAddressFields } from '../../shared/lib/fieldLimits';

export async function createOwnerBusiness({ businessName, slug, phone, businessType, formData }) {
  const { zip_code, state } = normalizeBusinessAddressFields(formData);
  return withAuthRetry(() => supabase.rpc('create_owner_business', {
    p_business_name: businessName,
    p_slug: slug,
    p_phone: phone,
    p_business_type: businessType,
    p_zip_code: zip_code,
    p_street: formData.street,
    p_number: formData.number,
    p_complement: formData.complement,
    p_neighborhood: formData.neighborhood,
    p_city: formData.city,
    p_state: state,
  }), 8000, 'create-owner-business');
}

export async function fetchOwnerResumeData(userId) {
  const [userResult, businessesResult] = await Promise.all([
    withAuthRetry(
      () => supabase.from('users').select('name').eq('id', userId).maybeSingle(),
      6000,
      'resume-user-profile'
    ),
    withAuthRetry(
      () => supabase.from('businesses')
        .select('id, name, slug, business_type, phone, zip_code, street, number, complement, neighborhood, city, state, created_at')
        .eq('owner_id', userId)
        .order('created_at', { ascending: true }),
      6000,
      'resume-businesses'
    ),
  ]);
  if (userResult.error) throw userResult.error;
  if (businessesResult.error) throw businessesResult.error;
  return { userData: userResult.data, businessRows: businessesResult.data || [] };
}

export async function completeOwnerBusinessOnboarding({ businessId, name, businessName, slug, phone, businessType, formatted_address }) {
  const { zip_code, state } = normalizeBusinessAddressFields(formatted_address);
  return withAuthRetry(
    () => supabase.rpc('complete_owner_business_onboarding', {
      p_business_id: businessId,
      p_user_name: name,
      p_business_name: businessName,
      p_slug: slug,
      p_phone: phone,
      p_business_type: businessType,
      p_zip_code: zip_code,
      p_street: formatted_address.street,
      p_number: formatted_address.number,
      p_complement: formatted_address.complement,
      p_neighborhood: formatted_address.neighborhood,
      p_city: formatted_address.city,
      p_state: state,
    }),
    8000,
    'complete-owner-onboarding'
  );
}
