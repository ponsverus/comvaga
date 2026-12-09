import { useCallback, useEffect, useRef, useState } from 'react';
import { ptBR } from '../../feedback/messages/ptBR.js';
import { supabase } from '../../supabase';
import { withAuthRetry } from '../../utils/authSession';

function timeToMin(t) {
  if (!t) return 0;
  const [h, m] = String(t).split(':').map(Number);
  return h * 60 + (m || 0);
}

export function useBookingSlots({ professional, service, todayISO, todayValid, onAlert }) {
  const [selectedDay, setSelectedDay] = useState(null);
  const [selectedSlot, setSelectedSlot] = useState(null);
  const [hotSlots, setHotSlots] = useState([]);
  const [allAvailability, setAllAvailability] = useState([]);
  const [showAll, setShowAll] = useState(false);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [slotsError, setSlotsError] = useState(null);
  const slotsRef = useRef(null);
  const resumeRef = useRef(null);
  const selectedDayRef = useRef(null);
  const slotsRequestRef = useRef(0);

  useEffect(() => () => {
    
    slotsRequestRef.current += 1;
    selectedDayRef.current = null;
  }, []);

  useEffect(() => {
    if (!todayValid || !selectedDayRef.current || selectedDayRef.current >= todayISO) return;
    selectedDayRef.current = null;
    slotsRequestRef.current += 1;
    setSelectedDay(null);
    setSelectedSlot(null);
    setHotSlots([]);
    setAllAvailability([]);
    setShowAll(false);
    setSlotsError(null);
    setSlotsLoading(false);
  }, [todayISO, todayValid]);

  const professionalId = professional?.id;
  const serviceDuration = service?.duration_minutes;
  const fetchSlots = useCallback(async (dayISO, { notify = true } = {}) => {
    if (!professionalId || !serviceDuration || !dayISO) return;

    const requestId = slotsRequestRef.current + 1;
    slotsRequestRef.current = requestId;
    const canApply = () => slotsRequestRef.current === requestId && selectedDayRef.current === dayISO;

    setSlotsLoading(true);
    setSlotsError(null);
    setHotSlots([]);
    setAllAvailability([]);
    setShowAll(false);
    setSelectedSlot(null);

    try {
      const durationMinutes = Number(serviceDuration);
      const { data, error } = await withAuthRetry(
        () => supabase.rpc('get_booking_slots', {
          p_professional_id: professionalId,
          p_date: dayISO,
          p_service_minutes: durationMinutes,
          p_margin_minutes: 5,
          p_mode: 'all',
        }),
        7000,
        'booking-slots'
      );
      if (error) throw error;
      if (!canApply()) return;

      const list = (data || []).map((slot) => ({
        time: String(slot.label || '').slice(0, 5),
        isHeat: !!slot.is_heat,
        isRaio: !!slot.is_lightning,
        start_time: slot.start_time || null,
        end_time: slot.end_time || null,
      }));
      const rank = (slot) => slot.isRaio ? 3 : slot.isHeat ? 2 : 1;
      const uniq = new Map();
      for (const slot of list) {
        if (!slot.time) continue;
        if (!uniq.has(slot.time) || rank(slot) > rank(uniq.get(slot.time))) uniq.set(slot.time, slot);
      }
      const final = [...uniq.values()].sort((a, b) => timeToMin(a.time) - timeToMin(b.time));
      const hot = final.filter((slot) => slot.isHeat || slot.isRaio);

      setAllAvailability(final);
      setHotSlots(hot);

      if (!final.length) {
        const message = ptBR.showcase.schedule_errors.no_slots;
        setSlotsError(message);
        if (notify) onAlert?.({ title: 'Horários', body: message, variant: 'warning', buttonText: 'OK' });
      }

      setTimeout(() => slotsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 80);
    } catch {
      if (!canApply()) return;
      const message = ptBR.showcase.schedule_errors.slots_load_error;
      setSlotsError(message);
      if (notify) onAlert?.({ title: 'Horários', body: message, variant: 'danger', buttonText: 'OK' });
    } finally {
      if (canApply()) setSlotsLoading(false);
    }
  }, [onAlert, professionalId, serviceDuration]);

  const handleSelectDay = (iso) => {
    selectedDayRef.current = iso;
    setSelectedDay(iso);
    fetchSlots(iso);
  };

  const handleSelectSlot = (slot) => {
    setSelectedSlot(slot);
    setTimeout(() => resumeRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 80);
  };

  return {
    selectedDay, selectedSlot, hotSlots, allAvailability, showAll, setShowAll,
    slotsLoading, slotsError, slotsRef, resumeRef, fetchSlots,
    handleSelectDay, handleSelectSlot,
  };
}
