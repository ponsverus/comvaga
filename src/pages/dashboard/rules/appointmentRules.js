export const HISTORY_PAGE_SIZE = 50;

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
