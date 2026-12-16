const shortMonth = new Intl.DateTimeFormat('pt-BR', { month: 'short', timeZone: 'UTC' });
const fullDate = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'full', timeZone: 'UTC' });

export const CALENDAR_WEEKDAYS_SHORT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

export function formatCalendarMonth(year, month) {
  const label = shortMonth.format(new Date(Date.UTC(year, month - 1, 1))).replace(/\.$/, '');
  return `${label} ${year}`;
}

export function formatCalendarDay(iso) {
  return fullDate.format(new Date(`${iso}T00:00:00Z`));
}

export function getDowFromDateSP(dateStr) {
  if (!dateStr) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr).trim());
  if (!match) return null;
  const [, year, month, day] = match;
  return new Date(Date.UTC(Number(year), Number(month) - 1, Number(day))).getUTCDay();
}
