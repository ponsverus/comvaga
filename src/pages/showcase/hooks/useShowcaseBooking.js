import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getEffectiveServicePrice } from '../../../shared/lib/money';
import { fetchShowcaseServiceById } from '../api/showcaseApi';
import { getBookingItemCountError, getBookingSelectionError } from '../../../features/booking/bookingSelection';
import { clearBookingIntent, getBookingIntent, saveBookingIntent } from '../../../features/booking/bookingIntent';

export function useShowcaseBooking({
  user,
  userType,
  todayISO,
  fetchNowFromDb,
  confirmKey,
  alertKey,
  navigate,
  location,
  loading,
  business,
  businessNameLabel,
  professionals,
  services,
  counterPlural,
  buildGoogleCalendarUrl,
  buildIcsEvent,
  calendarPlatformMode,
  billingStatus,
}) {
  const [calendarExport, setCalendarExport] = useState({ googleUrl: '', icsUrl: '', icsFilename: '' });
  const [flow, setFlow] = useState({ step: 'idle', professional: null, selectedServices: [], lastSlot: null });
  const [selectedProfessionalId, setSelectedProfessionalId] = useState(null);
  const [selectedServices, setSelectedServices] = useState([]);
  const rebookAppliedRef = useRef('');
  const rebookRunRef = useRef(0);
  const cancelPendingResume = useCallback(() => {
    rebookRunRef.current += 1;
    clearBookingIntent();
  }, []);
  const assistedBooking = location.state?.assistedBooking || null;
  const isAssistedBooking = !!(user && userType === 'professional' && assistedBooking?.clientId);
  const bookingAllowed = billingStatus?.booking_allowed !== false;
  useEffect(() => () => {
    rebookRunRef.current += 1;
  }, [business?.id, location.key, location.pathname, user?.id]);
  const canBookSelection = useCallback((selection) => {
    const error = getBookingSelectionError(selection, isAssistedBooking);
    if (!error) return true;
    alertKey(error);
    return false;
  }, [alertKey, isAssistedBooking]);

  const revokeCurrentIcs = useCallback(() => {
    setCalendarExport((prev) => {
      if (prev.icsUrl) URL.revokeObjectURL(prev.icsUrl);
      return { googleUrl: '', icsUrl: '', icsFilename: '' };
    });
  }, []);

  useEffect(() => {
    return () => {
      if (calendarExport.icsUrl) URL.revokeObjectURL(calendarExport.icsUrl);
    };
  }, [calendarExport.icsUrl]);

  useEffect(() => {
    const pending = !location.state?.rebook && location.state?.resumeBooking && user?.id && userType === 'client'
      ? getBookingIntent() : null;
    const rebook = location.state?.rebook || pending;
    if (!rebook || loading || (pending && pending.path !== location.pathname)) return;
    if (pending && (!business || business.id !== pending.businessId || !bookingAllowed)) {
      if (clearBookingIntent(pending)) {
        navigate(location.pathname, { replace: true, state: {} });
        if (business) alertKey(bookingAllowed ? 'booking_resume_unavailable' : 'schedule_blocked');
      }
      return;
    }
    if (!business?.id || !bookingAllowed) return;
    const rebookKey = `${location.key || location.pathname}:${rebook.professionalId || ''}:${rebook.serviceId || ''}:${pending?.createdAt || ''}`;
    if (rebookAppliedRef.current === rebookKey) return;
    const runId = ++rebookRunRef.current;
    let cancelled = false;
    const isCurrent = () => !cancelled && runId === rebookRunRef.current;
    (async () => {
      try {
        const professional = professionals.find((item) => item.id === rebook.professionalId);
        let service = pending ? null : services.find((item) =>
          item.id === rebook.serviceId &&
          item.professional_id === rebook.professionalId &&
          item.is_active !== false
        );
        if (professional && !service) {
          service = await fetchShowcaseServiceById({
            serviceId: rebook.serviceId,
            professionalId: rebook.professionalId,
          });
        }
        if (!isCurrent()) return;
        if (!professional || !service || service.is_active === false
          || (service.professional_id && service.professional_id !== professional.id)
          || (service.business_id && service.business_id !== business.id)) {
          if (pending && clearBookingIntent(pending)) {
            rebookAppliedRef.current = rebookKey;
            navigate(location.pathname, { replace: true, state: {} });
            alertKey('booking_resume_unavailable');
          }
          return;
        }
        if (pending && !clearBookingIntent(pending)) return;
        rebookAppliedRef.current = rebookKey;
        if (!canBookSelection([service])) return;
        setSelectedProfessionalId(null);
        setSelectedServices([]);
        revokeCurrentIcs();
        setFlow({ step: 'booking', professional, selectedServices: [service], lastSlot: null });
        navigate(location.pathname, { replace: true, state: {} });
      } catch {
        if (!isCurrent() || !pending) return;
        rebookAppliedRef.current = rebookKey;
        alertKey('booking_resume_error');
      }
    })();
    return () => { cancelled = true; };
  }, [alertKey, bookingAllowed, canBookSelection, services, loading, location.key, location.pathname, location.state, navigate, business, professionals, revokeCurrentIcs, user?.id, userType]);

  const requireLogin = useCallback(async (professional, service) => {
    if (!bookingAllowed) {
      alertKey('schedule_blocked');
      return false;
    }
    if (!user) {
      const runId = rebookRunRef.current;
      const ok = await confirmKey('schedule_need_login_confirm');
      if (runId !== rebookRunRef.current) return false;
      if (ok) {
        const saved = saveBookingIntent({
          path: business?.slug ? `/v/${business.slug}` : location.pathname,
          businessId: business?.id,
          professionalId: professional?.id,
          serviceId: service?.id,
        });
        if (!saved) alertKey('booking_intent_not_saved');
        navigate('/login');
      }
      return false;
    }
    if (!userType) {
      alertKey('profile_unconfirmed');
      return false;
    }
    if (userType !== 'client' && !isAssistedBooking) {
      alertKey('schedule_only_client');
      return false;
    }
    if (!todayISO) {
      try {
        await fetchNowFromDb();
      } catch {
        alertKey('schedule_time_unavailable');
        return false;
      }
    }
    return true;
  }, [alertKey, bookingAllowed, business, confirmKey, fetchNowFromDb, isAssistedBooking, location.pathname, navigate, todayISO, user, userType]);

  const handleBookNow = useCallback(async (professional, services) => {
    if (!(await requireLogin(professional, services?.[0]))) return;
    if (!canBookSelection(services)) return;
    cancelPendingResume();
    setSelectedProfessionalId(null);
    setSelectedServices([]);
    revokeCurrentIcs();
    setFlow({ step: 'booking', professional, selectedServices: services, lastSlot: null });
  }, [canBookSelection, cancelPendingResume, requireLogin, revokeCurrentIcs]);

  const handleToggleSelectedService = useCallback(async (professional, service) => {
    if (!(await requireLogin(professional, service))) return;
    const alreadySelected = selectedServices.some((item) => item.id === service.id);
    const countError = !alreadySelected && getBookingItemCountError(selectedServices.length + 1, isAssistedBooking);
    if (countError) { alertKey(countError); return; }
    cancelPendingResume();
    setSelectedServices((prev) => {
      const hasAnotherProfessional = selectedProfessionalId && selectedProfessionalId !== professional.id;
      if (hasAnotherProfessional) return prev;
      const alreadySelected = prev.some((item) => item.id === service.id);
      const next = alreadySelected ? prev.filter((item) => item.id !== service.id) : [...prev, service];
      if (getBookingItemCountError(next.length, isAssistedBooking)) return prev;
      if (next.length === 0) setSelectedProfessionalId(null);
      else setSelectedProfessionalId(professional.id);
      return next;
    });
  }, [alertKey, cancelPendingResume, isAssistedBooking, requireLogin, selectedProfessionalId, selectedServices]);

  const handleConfirmSelectedServices = useCallback(() => {
    if (!selectedServices.length) return;
    if (!canBookSelection(selectedServices)) return;
    cancelPendingResume();
    const professional = professionals.find((item) => item.id === selectedProfessionalId);
    if (!professional) return;
    revokeCurrentIcs();
    setFlow({ step: 'booking', professional, selectedServices, lastSlot: null });
    setSelectedProfessionalId(null);
    setSelectedServices([]);
  }, [canBookSelection, cancelPendingResume, professionals, revokeCurrentIcs, selectedProfessionalId, selectedServices]);

  const handleClearSelectedServices = useCallback(() => {
    setSelectedProfessionalId(null);
    setSelectedServices([]);
  }, []);

  const bookingServices = flow.selectedServices;
  const bookingProfessionalId = flow.professional?.id;
  const bookingProfessionalName = flow.professional?.name;
  const bookingBusinessId = business?.id;
  const bookingBusinessAddress = business?.formatted_address;
  const previousIcsUrl = calendarExport.icsUrl;

  const combinedService = useMemo(() => {
    if (!bookingServices?.length) return null;
    const firstService = bookingServices[0];
    const totalDurationMinutes = bookingServices.reduce((sum, item) => sum + Number(item?.duration_minutes || 0), 0);
    const valTotal = bookingServices.reduce((sum, item) => sum + getEffectiveServicePrice(item), 0);
    return {
      id: firstService.id,
      name: bookingServices.length === 1 ? firstService.name : `${bookingServices.length} ${counterPlural}`,
      duration_minutes: totalDurationMinutes,
      price: valTotal,
      offer_price: null,
      service_ids: bookingServices.map((item) => item.id).filter(Boolean),
    };
  }, [counterPlural, bookingServices]);

  const handleBookingConfirm = useCallback((slot) => {
    const firstService = bookingServices?.[0];
    const totalDurationMinutes = (bookingServices || []).reduce((sum, item) => sum + Number(item?.duration_minutes || 0), 0);
    const serviceNames = (bookingServices || []).map((item) => item?.name).filter(Boolean);
    const title = firstService?.name || 'Agendamento';
    const itemLabel = counterPlural.charAt(0).toUpperCase() + counterPlural.slice(1).toLowerCase();
    const eventDetails = [
      'Agendamento confirmado pelo Comvaga.',
      bookingProfessionalName ? `Profissional: ${bookingProfessionalName}` : '',
      serviceNames.length ? `${itemLabel}: ${serviceNames.join(', ')}` : '',
    ].filter(Boolean).join('\n');
    const formatted_address = bookingBusinessAddress || businessNameLabel || '';
    const googleUrl = buildGoogleCalendarUrl({
      title,
      dateISO: slot.dateISO,
      startHHMM: slot.start,
      endHHMM: slot.end,
      durationMinutes: totalDurationMinutes,
      eventDetails,
      formatted_address,
    });
    const icsFile = buildIcsEvent({
      title,
      dateISO: slot.dateISO,
      startHHMM: slot.start,
      endHHMM: slot.end,
      durationMinutes: totalDurationMinutes,
      eventDetails,
      formatted_address,
      uidSeed: `${bookingBusinessId || 'negocio'}-${bookingProfessionalId || 'profissional'}-${slot.dateISO}-${slot.start}`,
    });
    const icsBlob = new Blob([icsFile.content], { type: 'text/calendar;charset=utf-8' });
    if (previousIcsUrl) URL.revokeObjectURL(previousIcsUrl);
    const icsUrl = URL.createObjectURL(icsBlob);
    setCalendarExport({ googleUrl, icsUrl, icsFilename: icsFile.filename });
    setFlow((prev) => ({ ...prev, step: 'confirmed', lastSlot: slot }));
  }, [previousIcsUrl, bookingProfessionalId, bookingProfessionalName, bookingServices, buildIcsEvent, buildGoogleCalendarUrl, bookingBusinessAddress, bookingBusinessId, businessNameLabel, counterPlural]);

  const openGoogleCalendar = useCallback(() => {
    if (!calendarExport.googleUrl) return;
    window.open(calendarExport.googleUrl, '_blank', 'noopener,noreferrer');
  }, [calendarExport.googleUrl]);

  const downloadCalendarEvent = useCallback(() => {
    if (!calendarExport.icsUrl) return;
    const link = document.createElement('a');
    link.href = calendarExport.icsUrl;
    link.download = calendarExport.icsFilename || 'evento.ics';
    document.body.appendChild(link);
    link.click();
    link.remove();
  }, [calendarExport.icsFilename, calendarExport.icsUrl]);

  const calendarActionConfig = useMemo(() => {
    if (calendarPlatformMode === 'google-with-fallback') {
      return {
        primaryLabel: 'Abrir no Google Agenda',
        primaryAction: openGoogleCalendar,
        secondaryLabel: 'Baixar agendamento',
        secondaryAction: downloadCalendarEvent,
      };
    }
    if (calendarPlatformMode === 'ics') {
      return {
        primaryLabel: 'Baixar evento do calendário',
        primaryAction: downloadCalendarEvent,
        secondaryLabel: '',
        secondaryAction: null,
      };
    }
    return {
      primaryLabel: 'Baixar evento do calendário',
      primaryAction: downloadCalendarEvent,
      secondaryLabel: '',
      secondaryAction: null,
    };
  }, [openGoogleCalendar, downloadCalendarEvent, calendarPlatformMode]);

  return {
    flow,
    hasSelectedServices: selectedServices.length > 0,
    selectedServices,
    combinedService,
    calendarActionConfig,
    handleBookNow,
    handleToggleSelectedService,
    handleConfirmSelectedServices,
    handleClearSelectedServices,
    handleBookingConfirm,
    closeBooking: () => setFlow((prev) => ({ ...prev, step: 'idle' })),
    bookingSectionState: {
      selectedProfessionalId,
      selectedServices,
      onBookNow: handleBookNow,
      onToggleSelectedService: handleToggleSelectedService,
      isAssistedBooking,
      assistedClientId: assistedBooking?.clientId || null,
      assistedClientName: assistedBooking?.clientName || '',
      assistedReturnTo: assistedBooking?.returnTo || '/dashboard',
    },
  };
}
