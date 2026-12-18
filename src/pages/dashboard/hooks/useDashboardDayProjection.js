import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchDashboardDayProjection } from '../api/dashboardReportingApi';
import { useSectionLoads } from '../../../shared/hooks/useSectionLoads';
import { useSectionLoadFeedback } from '../../../feedback/useSectionLoadFeedback';
import { ptBR } from '../../../feedback/messages/ptBR';

function isInvalidProjectionDate(error) {
  return error?.message === 'invalid_projection_date';
}

function projectionRetryFailure(error) {
  return isInvalidProjectionDate(error)
    ? { ...ptBR.dashboard.projection_date_invalid, retry: undefined }
    : ptBR.alerts.section_refresh_failed;
}

function offsetDate(today, days) {
  if (!today) return '';
  const date = new Date(`${today}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function useDashboardDayProjection({ businessId, today, partnerProfessionalId }) {
  const [selection, setSelection] = useState(null);
  const maxDate = offsetDate(today, 180);
  const date = selection?.businessId === businessId && selection?.professionalId === partnerProfessionalId
    ? (selection.date < today ? today : selection.date)
    : offsetDate(today, 1);
  const [result, setResult] = useState(null);
  const { sections, loadSection, resetSections } = useSectionLoads();
  const scopeRef = useRef(null);
  const key = `${businessId}:${partnerProfessionalId || ''}:${date}:${today}`;

  const selectDate = useCallback((value) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value < today || value > maxDate) return;
    setSelection({ businessId, professionalId: partnerProfessionalId, date: value });
  }, [businessId, partnerProfessionalId, today, maxDate]);

  const load = useCallback((scope, { isActive = () => true, silent = false } = {}) => {
    scope.controller?.abort();
    const controller = new AbortController();
    scope.controller = controller;
    const pending = loadSection(scope.key, {
      announce: !silent,
      load: () => fetchDashboardDayProjection({
        businessId: scope.businessId,
        dateISO: scope.date,
        professionalId: scope.professionalId,
        signal: controller.signal,
      }),
      apply: (data) => setResult({ key: scope.key, data }),
      isActive: () => scopeRef.current === scope && scope.controller === controller && isActive(),
    });
    scope.pending = pending;
    return pending;
  }, [loadSection]);

  useEffect(() => {
    resetSections();
    if (!businessId || !date || !today) return;
    const scope = { key, businessId, date, professionalId: partnerProfessionalId, controller: null };
    scopeRef.current = scope;
    void load(scope);
    return () => {
      scopeRef.current = null;
      scope.controller?.abort();
    };
  }, [businessId, date, today, partnerProfessionalId, key, load, resetSections]);

  const refreshDayProjection = useCallback(async (options = {}) => {
    const scope = scopeRef.current;
    if (!scope || scope.key !== key) return null;
    const isActive = options.isActive || (() => true);
    if (!isActive()) return null;
    let pending = load(scope, options);

    // A date change or a newer refresh owns its own request. Join that request
    // after a discard so callers receive a confirmed result without another query.
    while (true) {
      const result = await pending;
      const current = scopeRef.current;
      if (!isActive() || !current || current.businessId !== scope.businessId
        || current.professionalId !== scope.professionalId) return null;
      if (result !== null || current.pending === pending) return result;
      pending = current.pending;
    }
  }, [key, load]);

  const section = sections[key];
  const invalidDate = isInvalidProjectionDate(section?.error);
  useSectionLoadFeedback(
    section?.announce !== false ? section : null,
    invalidDate ? ptBR.dashboard.projection_date_invalid : ptBR.dashboard.day_projection_load_error,
    { retryable: !invalidDate, failure: projectionRetryFailure },
  );
  const ready = section?.status === 'ready' && result?.key === key;
  return {
    projectionDate: date,
    projectionMaxDate: maxDate,
    setProjectionDate: selectDate,
    dayScheduleMetrics: ready ? result.data.dayScheduleMetrics : null,
    projectedRevenueMetrics: ready ? result.data.projectedRevenueMetrics : null,
    projectionLoading: !ready && section?.status !== 'failed',
    projectionFailed: section?.status === 'failed',
    refreshDayProjection,
  };
}
