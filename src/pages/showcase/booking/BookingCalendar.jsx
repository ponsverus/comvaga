import { getWorkingDaysFromAvailability } from '../../../entities/professional/availability.js';
import { parseISO, toISO, daysInMonth, firstDayOfMonth } from '../../../shared/lib/date/calendarDate.js';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, X, Loader2 } from 'lucide-react';
import { ptBR } from '../../../feedback/messages/ptBR.js';
import { getFeedbackState } from '../../../feedback/feedbackStore';
import FullScreenMessageView from '../../../feedback/ui/FullScreenMessageView';
import { useFeedbackState } from '../../../feedback/useFeedback';
import { CheckIcon } from '../../../shared/ui/icons';
import { ZapIcon } from '../../../shared/ui/icons';
import { useBookingSlots } from './useBookingSlots.js';
import { useBookingConfirmation } from './useBookingConfirmation.js';
import ModalDialog from '../../../shared/ui/ModalDialog.jsx';
import { formatMoneyBR, getEffectiveServicePrice } from '../../../shared/lib/money';
import { CALENDAR_WEEKDAYS_SHORT, formatCalendarDay, formatCalendarMonth } from '../../../shared/lib/date/calendarLabels.js';

const BOOKING_WINDOW_DAYS = 180;

function isoLt(a, b)        { return String(a) < String(b); }
function isoEq(a, b)        { return String(a) === String(b); }
function getWorkingDays(professional) {
  if (Array.isArray(professional?.availability) && professional.availability.length) {
    return getWorkingDaysFromAvailability(professional.availability);
  }
  return [1, 2, 3, 4, 5];
}

export default function BookingCalendar({
  professional,
  service,
  todayISO,
  officialTimeUnavailable = false,
  onRetryOfficialTime,
  onConfirm,
  onClose,
  businessId,
  businessGroup,
  actorUserId,
  assistedClientId = null,
  assistedBooking = false,
  activeTheme = 'dark',
  onAlert,
}) {
  const isLight = activeTheme === 'light';
  const today = parseISO(todayISO);
  // Use the official São Paulo date and UTC calendar arithmetic, not the device clock.
  const maxDateISO = today
    ? new Date(Date.UTC(today.year, today.month - 1, today.day + BOOKING_WINDOW_DAYS)).toISOString().slice(0, 10)
    : '';
  const [calendarView, setCalendarView] = useState(() => {
    const localTime = new Date();
    return {
      todayISO,
      year: today?.year ?? localTime.getFullYear(),
      month: today?.month ?? localTime.getMonth() + 1,
    };
  });
  if (calendarView.todayISO !== todayISO) {
    // A change in the official day returns the calendar to the current month.
    setCalendarView({
      todayISO,
      year: today?.year ?? calendarView.year,
      month: today?.month ?? calendarView.month,
    });
  }
  const { year: viewYear, month: viewMonth } = calendarView;
  const {
    selectedDay, selectedSlot, hotSlots, allAvailability, showAll, setShowAll,
    slotsLoading, slotsError, slotsRef, resumeRef, fetchSlots,
    handleSelectDay, handleSelectSlot,
  } = useBookingSlots({ professional, service, todayISO, todayValid: Boolean(today), onAlert });
  const { confirming, handleConfirm } = useBookingConfirmation({
    professional, service, selectedDay, selectedSlot, actorUserId, businessId, businessGroup,
    assistedBooking, assistedClientId, onConfirm, fetchSlots, onAlert,
  });
  const [retryingOfficialTime, setRetryingOfficialTime] = useState(false);
  const { open: feedbackOpen } = useFeedbackState();
  const officialTimeAlertOpen = !todayISO && officialTimeUnavailable && !feedbackOpen;
  const canRetryOfficialTime = typeof onRetryOfficialTime === 'function';
  const officialTimeAlert = useMemo(() => {
    const { title, body, retryButtonText, retryingButtonText } = ptBR.showcase.schedule_time_unavailable;
    return {
      type: canRetryOfficialTime ? 'confirm' : 'message',
      title,
      body,
      variant: 'warning',
      screen: isLight ? 'light' : 'dark',
      buttonText: canRetryOfficialTime
        ? (retryingOfficialTime ? retryingButtonText : retryButtonText)
        : 'Fechar',
      cancelText: 'Fechar',
    };
  }, [canRetryOfficialTime, isLight, retryingOfficialTime]);

  const containerRef = useRef(null);
  const closeButtonRef = useRef(null);
  const titleId = useId();
  const serviceNameId = useId();

  const handleDismiss = useCallback(() => {
    if (confirming || officialTimeAlertOpen || getFeedbackState().open) return;
    onClose?.();
  }, [confirming, officialTimeAlertOpen, onClose]);

  useEffect(() => {
    function handle(e) {
      if (containerRef.current && !containerRef.current.contains(e.target)) handleDismiss();
    }
    document.addEventListener('mousedown', handle);
    return () => document.removeEventListener('mousedown', handle);
  }, [handleDismiss]);

  const handleRetryOfficialTime = async () => {
    if (!onRetryOfficialTime || retryingOfficialTime) return;
    setRetryingOfficialTime(true);
    try {
      await onRetryOfficialTime();
    } catch {
      // The failed clock check keeps the alert open for another attempt.
    } finally {
      setRetryingOfficialTime(false);
    }
  };

  function moveMonth(offset) {
    setCalendarView((view) => {
      const next = new Date(view.year, view.month - 1 + offset, 1);
      const nextMonthStart = toISO(next.getFullYear(), next.getMonth() + 1, 1);
      if (!maxDateISO || nextMonthStart > maxDateISO || nextMonthStart.slice(0, 7) < todayISO.slice(0, 7)) return view;
      return { ...view, year: next.getFullYear(), month: next.getMonth() + 1 };
    });
  }

  const canGoPrev    = !(viewYear === today?.year && viewMonth === today?.month);
  const canGoNext    = Boolean(maxDateISO && toISO(viewYear, viewMonth, 1).slice(0, 7) < maxDateISO.slice(0, 7));
  const workingDays = getWorkingDays(professional);
  const displayedPrice = formatMoneyBR(getEffectiveServicePrice(service));

  const totalDays = daysInMonth(viewYear, viewMonth);
  const startDow  = firstDayOfMonth(viewYear, viewMonth);
  const cells     = [...Array(startDow).fill(null), ...Array.from({ length: totalDays }, (_, i) => i + 1)];

  const containerBg     = isLight ? 'bg-white border-gray-200'           : 'bg-dark-100 border-gray-800';
  const headerBorder    = isLight ? 'border-gray-200'                    : 'border-gray-800';
  const labelColor      = isLight ? 'text-gray-500'                      : 'text-gray-500';
  const titleColor      = isLight ? 'text-gray-900'                      : 'text-white';
  const subtitleColor   = isLight ? 'text-gray-500'                      : 'text-gray-400';
  const subMutedColor   = isLight ? 'text-gray-400'                      : 'text-gray-600';
  const closeBtn        = isLight ? 'text-gray-400 hover:text-gray-700 hover:bg-gray-100' : 'text-gray-500 hover:text-white hover:bg-dark-200';
  const navBtn          = isLight ? 'hover:bg-gray-100 text-gray-400 hover:text-gray-700' : 'hover:bg-dark-200 text-gray-400 hover:text-white';
  const monthColor      = isLight ? 'text-gray-900'                      : 'text-white';
  const weekdayColor    = isLight ? 'text-gray-400'                      : 'text-gray-500';
  const dayDisabled     = isLight ? 'text-gray-300 cursor-not-allowed'   : 'text-gray-700 cursor-not-allowed';
  const dayNormal       = isLight ? 'text-gray-700 hover:bg-gray-100 hover:text-gray-900' : 'text-gray-300 hover:bg-dark-200 hover:text-white';
  const dayToday        = isLight ? 'text-gray-900 font-bold'            : 'text-primary';
  const loadingColor    = isLight ? 'text-gray-400'                      : 'text-gray-500';
  const clockLoadingClass = isLight ? 'bg-amber-50 border-amber-300 text-amber-700' : 'bg-yellow-500/10 border-yellow-500/30 text-yellow-300';
  const showMoreBtn     = isLight ? 'border-gray-300 bg-gray-50 text-gray-600 hover:border-gray-400 hover:text-gray-800' : 'border-gray-700 bg-dark-200 text-gray-300 hover:border-gray-500 hover:text-white';
  const confirmBtnClass = isLight
    ? 'bg-gray-900 text-white hover:bg-gray-700'
    : 'bg-gradient-to-r from-primary to-yellow-600 text-black';

  const calendar = (
    <ModalDialog
      open
      onDismiss={handleDismiss}
      labelledBy={`${titleId} ${serviceNameId}`}
      initialFocusRef={closeButtonRef}
      overlayClassName="bg-black/80"
    >
      <div
        ref={containerRef}
        className={`border rounded-custom w-full max-w-md max-h-[92vh] overflow-y-auto ${containerBg}`}
      >
        <div className={`flex items-center justify-between px-6 pt-6 pb-4 border-b ${headerBorder}`}>
          <div className="min-w-0">
            <h2 id={titleId} className={`text-xs uppercase tracking-wide ${labelColor}`}>Agendamento</h2>
            <div id={serviceNameId} className={`font-normal truncate ${titleColor}${service?.service_ids?.length > 1 ? ' uppercase' : ''}`}>{service?.name}</div>
            <div className={`text-xs mt-0.5 ${subtitleColor}`}>
              <span className="uppercase">{professional?.name}</span>
              {service?.duration_minutes && <span className={`uppercase ml-2 ${subMutedColor}`}>• {service.duration_minutes} Min</span>}
              <span className="ml-2 text-voferta">• R$ {displayedPrice}</span>
            </div>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            onClick={handleDismiss}
            aria-disabled={confirming}
            aria-label="Fechar calendário"
            className={`shrink-0 ml-4 p-1.5 rounded-button transition-colors aria-disabled:opacity-60 ${closeBtn}`}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-6 py-5 space-y-6">
          {!todayISO && !officialTimeUnavailable && (
            <p role="status" className={`rounded-button border p-3 text-center text-sm font-normal ${clockLoadingClass}`}>
              Sincronizando horário oficial...
            </p>
          )}

          {todayISO && (
          <div>
            <div className="flex items-center justify-between mb-4">
              <button
                type="button"
                onClick={() => moveMonth(-1)}
                disabled={!canGoPrev}
                aria-label="Mês anterior"
                className={`p-1.5 rounded transition-colors disabled:opacity-30 disabled:cursor-not-allowed ${navBtn}`}
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className={`text-sm font-normal uppercase tracking-wide select-none ${monthColor}`}>
                {formatCalendarMonth(viewYear, viewMonth)}
              </span>
              <button
                type="button"
                onClick={() => moveMonth(1)}
                disabled={!canGoNext}
                aria-label="Próximo mês"
                className={`p-1.5 rounded transition-colors disabled:opacity-30 disabled:cursor-not-allowed ${navBtn}`}
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-7 mb-1">
              {CALENDAR_WEEKDAYS_SHORT.map((l, i) => (
                <div key={i} className={`text-center text-[10px] uppercase py-1 select-none ${weekdayColor}`}>{l}</div>
              ))}
            </div>

            <div className="grid grid-cols-7 gap-y-1">
              {cells.map((day, i) => {
                if (day === null) return <div key={`e-${i}`} />;
                const iso        = toISO(viewYear, viewMonth, day);
                const dow        = (startDow + day - 1) % 7;
                const isPast     = isoLt(iso, todayISO);
                const isToday    = isoEq(iso, todayISO);
                const isWorkday  = workingDays.includes(dow);
                const isSelected = selectedDay && isoEq(iso, selectedDay);
                const isDisabled = isPast || !maxDateISO || isoLt(maxDateISO, iso) || !isWorkday;
                return (
                  <button
                    key={day}
                    type="button"
                    disabled={isDisabled}
                    onClick={() => !isDisabled && handleSelectDay(iso)}
                    aria-label={formatCalendarDay(iso)}
                    aria-pressed={Boolean(isSelected)}
                    aria-current={isToday ? 'date' : undefined}
                    className={[
                      'h-9 w-9 mx-auto flex items-center justify-center text-sm font-normal transition-colors select-none rounded-full',
                      isSelected
                        ? 'bg-vprimary text-vprimary-text'
                        : isToday && !isDisabled
                          ? dayToday
                          : isDisabled
                            ? dayDisabled
                            : dayNormal,
                    ].join(' ')}
                  >
                    {day}
                  </button>
                );
              })}
            </div>
          </div>
          )}

          {todayISO && selectedDay && (
            <div ref={slotsRef}>
              {slotsLoading && (
                <div className={`flex items-center justify-center py-8 ${loadingColor}`}>
                  <Loader2 className="w-5 h-5 animate-spin mr-2" />
                  <span className="uppercase text-sm">Buscando horários...</span>
                </div>
              )}

              {!slotsLoading && !slotsError && allAvailability.length > 0 && (() => {
                const hotTimes      = new Set(hotSlots.map(h => h.time));
                const extraSlots = allAvailability.filter(h => !hotTimes.has(h.time));
                return (
                  <div>
                    {hotSlots.length > 0 ? (
                      <>
                        <div className="grid grid-cols-3 sm:grid-cols-4 gap-3 mb-3">
                          {hotSlots.map((h, i) => (
                            <SlotButton key={`hot-${i}`} slot={h} isSelected={selectedSlot?.time === h.time} onClick={handleSelectSlot} isLight={isLight} />
                          ))}
                        </div>
                        <button
                          type="button"
                          onClick={() => setShowAll(v => !v)}
                          className={`w-full py-2.5 rounded-full border text-sm font-normal uppercase transition-colors ${showMoreBtn}`}
                        >
                          {showAll ? 'Ocultar horários' : 'Ver mais horários'}
                        </button>
                        {showAll && extraSlots.length > 0 && (
                          <div className="grid grid-cols-3 sm:grid-cols-4 gap-3 mt-3">
                            {extraSlots.map((h, i) => (
                              <SlotButton key={`extra-${i}`} slot={h} isSelected={selectedSlot?.time === h.time} onClick={handleSelectSlot} isLight={isLight} />
                            ))}
                          </div>
                        )}
                        {showAll && extraSlots.length === 0 && (
                          <p className={`uppercase text-center text-xs mt-3 ${isLight ? 'text-gray-400' : 'text-gray-600'}`}>Escolha acima</p>
                        )}
                      </>
                    ) : (
                      <div className="grid grid-cols-3 sm:grid-cols-4 gap-3">
                        {allAvailability.map((h, i) => (
                          <SlotButton key={`all-${i}`} slot={h} isSelected={selectedSlot?.time === h.time} onClick={handleSelectSlot} isLight={isLight} />
                        ))}
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>
          )}

          {todayISO && selectedSlot && (
            <div ref={resumeRef}>
              <button
                type="button"
                onClick={handleConfirm}
                disabled={confirming}
                className={`w-full py-3 rounded-button font-normal uppercase disabled:opacity-60 flex items-center justify-center gap-2 transition-colors ${confirmBtnClass}`}
              >
                {confirming
                  ? <><Loader2 className="w-4 h-4 animate-spin" /> Confirmando...</>
                  : <><CheckIcon className="w-4 h-4" /> Confirmar agendamento</>
                }
              </button>
            </div>
          )}
        </div>
      </div>
    </ModalDialog>
  );

  return (
    <>
      {calendar}
      <FullScreenMessageView
        open={officialTimeAlertOpen}
        payload={officialTimeAlert}
        primaryDisabled={retryingOfficialTime}
        onClose={(confirmed) => {
          if (confirmed && canRetryOfficialTime) void handleRetryOfficialTime();
          else onClose?.();
        }}
      />
    </>
  );
}

function SlotButton({ slot, isSelected, onClick, isLight }) {
  const baseSelected  = 'bg-vprimary text-vprimary-text border-vprimary';
  const baseRaio      = isLight
    ? 'bg-gray-50 border-gray-300 hover:border-gray-900 text-gray-800'
    : 'bg-dark-200 border-gray-800 hover:border-primary text-white';
  const baseHeat      = isLight
    ? 'bg-gray-50 border-gray-900/40 text-gray-900 hover:bg-gray-100'
    : 'bg-dark-200 border-primary/40 text-primary hover:bg-primary/10';
  const baseNormal    = isLight
    ? 'bg-white border-gray-200 hover:border-gray-500 text-gray-700'
    : 'bg-dark-200 border-gray-800 hover:border-primary text-gray-300';

  return (
    <button
      type="button"
      onClick={() => onClick(slot)}
      aria-pressed={isSelected}
      className={[
        'relative min-h-9 rounded-full border py-2 text-sm uppercase font-normal text-center transition-colors',
        slot.isRaio && !isSelected ? 'pl-4 pr-7' : 'px-4',
        isSelected
          ? baseSelected
          : slot.isRaio
            ? baseRaio
            : slot.isHeat
              ? baseHeat
              : baseNormal,
      ].join(' ')}
    >
      {slot.isRaio && !isSelected && (
        <ZapIcon strokeWidth={1.5} className={`absolute right-2 top-1/2 h-3 w-3 -translate-y-1/2 ${isLight ? 'text-gray-700' : 'text-primary'}`} />
      )}
      <span className="tabular-nums normal-case">{slot.time}</span>
    </button>
  );
}
