import { ptBR } from '../../feedback/messages/ptBR.js';

export const HISTORY_PAGE_SIZE = 50;
export const EMPTY_SERVICE_FORM = {
  name: '',
  duration_minutes: '',
  price: '',
  offer_price: '',
  professional_id: '',
};
export const toNumberOrNull = (v) => {
  if (v === '' || v == null) return null;
  const n = Math.round(Number(v) * 100) / 100;
  return Number.isFinite(n) ? n : null;
};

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

export const toUpperClean = (s) => String(s || '').trim().replace(/\s+/g, ' ').toUpperCase();
export const getBizLabel = (group, key) =>
  ptBR?.dashboard?.business?.[key]?.[group] ?? '';
