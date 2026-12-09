import { useEffect, useRef, useState } from 'react';
import { FunctionsFetchError, FunctionsRelayError } from '@supabase/supabase-js';
import { ptBR } from '../../feedback/messages/ptBR.js';
import { withAuthRetry } from '../../utils/authSession';
import { invokeProtectedAction } from '../../utils/protectedAction';
import { isRateLimitError } from '../../utils/errorUtils';

function isConnectionError(error) {
  const cause = error?.cause;
  const raw = `${error?.code || ''} ${error?.message || ''} ${cause?.code || ''} ${cause?.message || ''}`.toLowerCase();

  return error instanceof FunctionsFetchError
    || error instanceof FunctionsRelayError
    || cause instanceof FunctionsFetchError
    || cause instanceof FunctionsRelayError
    || raw.includes('request_timeout')
    || raw.includes('timeout')
    || raw.includes('failed to fetch')
    || raw.includes('networkerror');
}

export function useBookingConfirmation({
  professional, service, selectedDay, selectedSlot, actorUserId, businessId, businessGroup,
  assistedBooking, assistedClientId, onConfirm, fetchSlots, onAlert,
}) {
  const [confirming, setConfirming] = useState(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);
  const serviceIds = Array.isArray(service?.service_ids) && service.service_ids.length
    ? service.service_ids.filter(Boolean)
    : [service?.id].filter(Boolean);

  const handleConfirm = async () => {
    const bookingClientId = assistedBooking ? assistedClientId : null;
    if (!selectedSlot || !selectedDay || !actorUserId || !businessId) return;
    if (assistedBooking && !bookingClientId) return;

    setConfirming(true);
    try {
      const isMultiple = serviceIds.length > 1;
      const bookingRequest = () => isMultiple
        ? invokeProtectedAction(assistedBooking ? 'create_multiple_assisted_bookings' : 'create_multiple_bookings', {
            ...(assistedBooking ? { p_client_id: bookingClientId } : {}),
            p_business_id: businessId,
            p_professional_id: professional.id,
            p_service_ids: serviceIds,
            p_date: selectedDay,
            p_start_time: selectedSlot.time,
          })
        : invokeProtectedAction(assistedBooking ? 'create_assisted_booking' : 'create_booking', {
            ...(assistedBooking ? { p_client_id: bookingClientId } : {}),
            p_business_id: businessId,
            p_professional_id: professional.id,
            p_service_id: serviceIds[0],
            p_date: selectedDay,
            p_start_time: selectedSlot.time,
          });
      const { data, error } = await withAuthRetry(bookingRequest, 8000, 'booking-confirm');
      if (error) throw error;

      const rows = Array.isArray(data) ? data : (data ? [data] : []);
      const firstResult = rows[0];
      const lastResult = rows[rows.length - 1];
      onConfirm?.({
        start: firstResult?.start_time ?? selectedSlot.time,
        end: lastResult?.end_time ?? null,
        label: selectedSlot.time,
        dateISO: selectedDay,
      });
    } catch (error) {
      
      if (!mountedRef.current) return;
      const msg = `${error?.code || ''} ${error?.message || ''} ${error?.details || ''} ${error?.hint || ''}`.toLowerCase();
      const limited = isRateLimitError(error);
      const notAllowed = msg.includes('access_denied');
      const connectionFailed = isConnectionError(error);
      const scheduleBlocked = msg.includes('blocked');
      const expired = msg.includes('booking_slot_expired');
      const outsideWorkingHours = msg.includes('slot_outside_working_hours');
      const overlap = msg.includes('booking_conflicts_with_break')
        || msg.includes('conflict')
        || msg.includes('overlap')
        || msg.includes('exclusion')
        || String(error?.code || '') === '23P01';
      let errorMessage;
      if (scheduleBlocked) {
        errorMessage = ptBR.showcase.schedule_errors.plan_blocked;
      } else if (limited) {
        errorMessage = ptBR.showcase.schedule_errors.rate_limit;
      } else if (expired) {
        errorMessage = ptBR.showcase.schedule_errors.slot_expired;
        fetchSlots(selectedDay);
      } else if (outsideWorkingHours) {
        const messages = ptBR.showcase.schedule_errors.slot_outside_working_hours;
        errorMessage = messages[businessGroup] ?? messages.services;
        fetchSlots(selectedDay);
      } else if (overlap) {
        errorMessage = ptBR.showcase.schedule_errors.slot_conflict;
        fetchSlots(selectedDay);
      } else if (notAllowed) {
        errorMessage = ptBR.showcase.schedule_errors.not_allowed;
      } else if (connectionFailed) {
        errorMessage = ptBR.showcase.schedule_errors.connection;
      } else {
        errorMessage = ptBR.showcase.schedule_errors.unexpected;
      }
      onAlert?.({
        title: 'Agendamento',
        body: errorMessage,
        variant: expired || outsideWorkingHours || overlap || limited ? 'warning' : 'danger',
        buttonText: 'OK',
      });
    } finally {
      if (mountedRef.current) setConfirming(false);
    }
  };

  return { confirming, handleConfirm };
}
