import { supabase } from '../../../shared/api/supabase';
import { withAuthRetry } from '../../../shared/lib/auth/authSession';
import { invokeProtectedAction } from '../../../shared/api/protectedAction';
import { insertWithStableId } from './insertWithStableId';

function isAdminExcludedProfessional(row) {
  return row?.status === 'deleted';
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

export async function approvePartnerProfessional(professionalId, businessId) {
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
