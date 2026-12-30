import { useEffect, useRef, useState } from 'react';
import { FunctionsFetchError, FunctionsRelayError } from '@supabase/supabase-js';
import { ptBR } from '../../../feedback/messages/ptBR.js';
import { withAuthRetry } from '../../../shared/lib/auth/authSession';
import { invokeProtectedAction } from '../../../shared/api/protectedAction';
import { isRateLimitError } from '../../../shared/lib/errors/errorUtils';
import { getBookingItemCountError } from '../../../features/booking/bookingSelection';
import { getDurationError } from '../../../entities/service/serviceDuration';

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
    const durationError = getBookingItemCountError(serviceIds.length, assistedBooking) || getDurationError(service?.duration_minutes);
    if (durationError) {
      onAlert?.({
        title: ptBR.showcase.schedule_alert_titles.booking,
        body: ptBR.showcase.schedule_errors[durationError],
        variant: 'warning', buttonText: ptBR.alerts.actions.ok,
      });
      return;
    }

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
      const messages = ptBR.showcase.schedule_errors;
      const reason = error?.code === '23P01' ? 'slot_conflict' : error?.message?.trim().toLowerCase();
      const outsideHours = messages.slot_outside_working_hours;
      const slotErrors = {
        booking_slot_expired: messages.slot_expired,
        slot_outside_working_hours: outsideHours[businessGroup] ?? outsideHours.services,
        booking_conflicts_with_break: messages.booking_conflicts_with_break,
        slot_conflict: messages.slot_conflict,
        day_off_schedule: messages.day_off_schedule,
      };
      let body = messages.unexpected;
      let variant = 'danger';
      let sequence;

      if (isRateLimitError(error)) {
        body = messages.rate_limit;
        variant = 'warning';
      } else if (Object.hasOwn(slotErrors, reason)) {
        body = slotErrors[reason];
        variant = 'warning';
        sequence = Symbol('booking-retry');
      } else if (reason === 'blocked: active subscription or payment method required for new bookings') {
        body = messages.plan_blocked;
      } else if (reason === 'invalid_service') {
        body = messages.invalid_service;
        variant = 'warning';
      } else if (reason === 'professional_inactive') {
        body = messages.professional_inactive;
      } else if (reason === 'invalid_client') {
        body = assistedBooking ? messages.invalid_assisted_client : messages.invalid_client;
      } else if (['invalid_booking_duration', 'booking_duration_limit_exceeded', 'booking_item_limit_exceeded'].includes(reason)) {
        body = messages[reason];
        variant = 'warning';
      } else if (reason === 'access_denied') {
        body = messages.not_allowed;
      } else if (isConnectionError(error)) {
        body = assistedBooking ? messages.assisted_connection : messages.connection;
      }
      onAlert?.({
        title: ptBR.showcase.schedule_alert_titles.booking,
        body,
        variant,
        buttonText: ptBR.alerts.actions.ok,
        ...(sequence ? { sequence } : {}),
      });
      if (sequence) void fetchSlots(selectedDay, { sequence });
    } finally {
      if (mountedRef.current) setConfirming(false);
    }
  };

  return { confirming, handleConfirm };
}
