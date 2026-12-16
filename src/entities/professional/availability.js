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

export function mapAvailabilityRow(row) {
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
