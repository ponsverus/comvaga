export function formatDateBR(date, emptyLabel = '') {
  if (!date) return emptyLabel;
  const [year, month, day] = String(date).split('-');
  if (!year || !month || !day) return String(date);
  return [day, month, year].join('.');
}
