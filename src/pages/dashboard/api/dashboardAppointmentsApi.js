import { supabase } from '../../../shared/api/supabase';
import { withAuthRetry } from '../../../shared/lib/auth/authSession';
import { invokeProtectedAction } from '../../../shared/api/protectedAction';

function getClientPhone(row) {
  return String(row?.client_phone ?? '').trim();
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
