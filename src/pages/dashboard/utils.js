import { ptBR } from '../../feedback/messages/ptBR.js';
import { PROFISSIONAL_STATUS_DOT_CLASS } from '../../utils/professionalStatus.js';
import { SUPPORT_PHONE_E164, getSupportHref } from '../../support.js';

export const STATUS_COLOR_CLASS = PROFISSIONAL_STATUS_DOT_CLASS;

export const SUPORTE_PHONE_E164 = SUPPORT_PHONE_E164;
export const SUPORTE_MSG = 'Olá, sou cadastrado como Profissional e gostaria de uma ajuda especializada para o meu perfil. Pode me orientar?';
export const SUPORTE_HREF = getSupportHref('professional');

export const AG_PAGE_SIZE = 50;
export const IMAGE_EXT_BY_MIME = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};
export const WEEKDAYS = [
  { value: 0, label: 'DOM' },
  { value: 1, label: 'SEG' },
  { value: 2, label: 'TER' },
  { value: 3, label: 'QUA' },
  { value: 4, label: 'QUI' },
  { value: 5, label: 'SEX' },
  { value: 6, label: 'SÁB' },
];

export const DEFAULT_PROFESSIONAL_AVAILABILITY = WEEKDAYS.map((day) => ({
  day_of_week: day.value,
  is_active: [1, 2, 3, 4, 5].includes(day.value),
  start_time: '08:00',
  end_time: '18:00',
  break_start_time: '',
  break_end_time: '',
}));

export function normalizeProfessionalAvailability(professional = {}) {
  const byDay = new Map();

  if (Array.isArray(professional?.availability)) {
    for (const item of professional.availability) {
      const day = Number(item?.day_of_week);
      if (!Number.isInteger(day) || day < 0 || day > 6) continue;
      byDay.set(day, {
        day_of_week: day,
        is_active: item?.is_active !== false,
        start_time: String(item?.start_time || '08:00').slice(0, 5),
        end_time: String(item?.end_time || '18:00').slice(0, 5),
        break_start_time: item?.break_start_time ? String(item.break_start_time).slice(0, 5) : '',
        break_end_time: item?.break_end_time ? String(item.break_end_time).slice(0, 5) : '',
      });
    }
  }

  return WEEKDAYS.map((day) => byDay.get(day.value) || {
    day_of_week: day.value,
    is_active: [1, 2, 3, 4, 5].includes(day.value),
    start_time: '08:00',
    end_time: '18:00',
    break_start_time: '',
    break_end_time: '',
  });
}

export function getAvailabilityForDay(availability, dayOfWeek) {
  if (dayOfWeek == null || dayOfWeek === '') return null;
  const day = Number(dayOfWeek);
  if (!Number.isInteger(day) || day < 0 || day > 6) return null;
  return (Array.isArray(availability) ? availability : []).find((h) => Number(h?.day_of_week) === day) || null;
}

export function getWorkingDaysFromAvailability(availability) {
  return (Array.isArray(availability) ? availability : [])
    .filter((h) => h?.is_active !== false)
    .map((h) => Number(h.day_of_week))
    .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
    .sort((a, b) => a - b);
}

export function formatAvailabilitySummary(availability, highlightedDay = null) {
  const active = (Array.isArray(availability) ? availability : []).filter((h) => h?.is_active !== false);
  if (!active.length) return 'Sem dias ativos';

  const highlighted = getAvailabilityForDay(active, highlightedDay);
  if (highlighted) {
    const label = WEEKDAYS.find((w) => w.value === Number(highlightedDay))?.label || '';
    const range = `${String(highlighted.start_time || '08:00').slice(0, 5)} - ${String(highlighted.end_time || '18:00').slice(0, 5)}`;
    return highlighted.is_active !== false
      ? `${label} ${range}`
      : `${label} INATIVO`;
  }

  const groups = new Map();
  for (const h of active) {
    const key = `${String(h.start_time || '08:00').slice(0, 5)}-${String(h.end_time || '18:00').slice(0, 5)}`;
    groups.set(key, [...(groups.get(key) || []), Number(h.day_of_week)]);
  }
  const [range, days] = [...groups.entries()].sort((a, b) => b[1].length - a[1].length)[0];
  const labels = days.map((d) => WEEKDAYS.find((w) => w.value === d)?.label).filter(Boolean).join(' • ');
  return groups.size === 1 ? `${labels} ${range.replace('-', ' - ')}` : `${labels} ${range.replace('-', ' - ')} + OUTROS`;
}

export function getWeekSummary(availability, highlightedDay = null) {
  return WEEKDAYS.map((day) => {
    const item = (Array.isArray(availability) ? availability : []).find((h) => Number(h?.day_of_week) === day.value);
    const is_active = item?.is_active !== false;
    const highlighted = highlightedDay != null && highlightedDay !== '' && Number(highlightedDay) === day.value;
    return {
      ...day,
      is_active,
      highlighted,
      item,
    };
  });
}

export const toNumberOrNull = (v) => {
  if (v === '' || v == null) return null;
  const n = Math.round(Number(v) * 100) / 100;
  return Number.isFinite(n) ? n : null;
};

export const sameDay = (a, b) => String(a || '') === String(b || '');

export function timeToMinutes(t) {
  if (!t) return 0;
  const [h, m] = String(t).split(':').map(Number);
  return (h * 60) + (m || 0);
}

export const getAppointmentDate = (a) => String(a?.date ?? '');
export const getAppointmentStartTime = (a) => String(a?.start_time ?? '').slice(0, 5);
export const compareAppointmentDateTimeDesc = (a, b) => {
  const d = getAppointmentDate(b).localeCompare(getAppointmentDate(a));
  if (d !== 0) return d;
  const h = getAppointmentStartTime(b).localeCompare(getAppointmentStartTime(a));
  if (h !== 0) return h;
  return String(a?.id || '').localeCompare(String(b?.id || ''));
};

export const normalizeStatus = (s) =>
  String(s || '').trim().toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export const isCancelStatus = (s) => normalizeStatus(s).includes('canceled');
export const isDoneStatus = (s) => normalizeStatus(s) === 'completed';
export const computeStatusFromDb = (a) => String(a?.status || '');

export function isScheduledDowngradeSync(status) {
  return Boolean(status?.plan_change_scheduled)
    && String(status?.pending_plan_change_type || '').toLowerCase() === 'downgrade'
    && String(status?.provider_sync_operation || '').toLowerCase() === 'apply_downgrade'
    && ['pending', 'retryable'].includes(String(status?.provider_sync_status || '').toLowerCase());
}
export function isCancellationScheduled(status) {
  return Boolean(status?.cancellation_scheduled)
    || (
      String(status?.status || '').toLowerCase() === 'active'
      && Boolean(status?.canceled_at)
      && Boolean(status?.access_ends_label || status?.access_ends_on)
    );
}

export function hasPaymentHistory(status) {
  return Boolean(
    status?.provider_subscription_id
    || status?.current_period_start
    || status?.current_period_end
    || Number(status?.current_period_price_cents || 0) > 0
  );
}

export function formatDateBRFromISO(dateStr) {
  if (!dateStr) return 'Selecionar';
  const [y, m, d] = String(dateStr).split('-');
  if (!y || !m || !d) return String(dateStr);
  return `${d}.${m}.${y}`;
}

export function getImageExt(file) {
  return IMAGE_EXT_BY_MIME[file?.type] || null;
}

export const toUpperClean = (s) => String(s || '').trim().replace(/\s+/g, ' ').toUpperCase();
export function getServicePrice(service) {
  const price = Number(service?.price ?? 0);
  const rawOfferPrice = service?.offer_price;
  const offerPrice = (rawOfferPrice == null || rawOfferPrice === '') ? null : Number(rawOfferPrice);
  if (offerPrice != null && Number.isFinite(offerPrice) && offerPrice > 0 && offerPrice < price) return offerPrice;
  return price;
}

export function getAppointmentPrice(a) {
  const raw = a?.final_price;
  if (raw != null && raw !== '') {
    const frozen = Number(raw);
    if (Number.isFinite(frozen) && frozen >= 0) return frozen;
  }
  return getServicePrice(a?.services);
}

export const normalizeKey = (s) => String(s || '').trim().toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

export const getBizLabel = (group, key) =>
  ptBR?.dashboard?.business?.[key]?.[group] ?? '';
