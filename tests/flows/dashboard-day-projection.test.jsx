import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { fetchDashboardDayProjection } from '../../src/pages/dashboard/api/dashboardReportingApi';
import { useDashboardDayProjection } from '../../src/pages/dashboard/hooks/useDashboardDayProjection';
import DaySchedule from '../../src/pages/dashboard/components/DaySchedule';
import ProjectedRevenue from '../../src/pages/dashboard/components/ProjectedRevenue';

const feedback = vi.hoisted(() => ({ showSectionFailure: vi.fn(), showCustom: vi.fn() }));
vi.mock('../../src/feedback/useFeedback', () => ({ useFeedback: () => feedback }));
vi.mock('../../src/pages/dashboard/api/dashboardReportingApi', () => ({ fetchDashboardDayProjection: vi.fn() }));

const base = { businessId: 'business', today: '2026-12-20', partnerProfessionalId: 'professional' };
function data(date, revenue = 100) {
  return {
    dayScheduleMetrics: { day_schedule: { date, total_minutes: 540, occupied_minutes: 60, idle_minutes: 480, valid_appointments: 1, reserved_time_percent: 11.1 } },
    projectedRevenueMetrics: { projected_revenue_metrics: { date, total_appointments: 1, projected_revenue: revenue, average_ticket: revenue } },
  };
}
beforeEach(() => vi.resetAllMocks());

it('loads tomorrow once and both date controls update the same pair', async () => {
  fetchDashboardDayProjection.mockImplementation(async ({ dateISO }) => data(dateISO));
  function Pair() {
    const p = useDashboardDayProjection(base);
    const shared = { date: p.projectionDate, onDateChange: p.setProjectionDate, today: base.today, maxDate: p.projectionMaxDate, failed: p.projectionFailed };
    return <><DaySchedule {...shared} dayScheduleMetrics={p.dayScheduleMetrics} dayScheduleMetricsLoading={p.projectionLoading} />
      <ProjectedRevenue {...shared} projectedRevenueMetrics={p.projectedRevenueMetrics} projectedRevenueMetricsLoading={p.projectionLoading} /></>;
  }
  render(<Pair />);
  await act(async () => {});
  expect(fetchDashboardDayProjection).toHaveBeenCalledTimes(1);
  expect(screen.getAllByRole('button', { name: '21.12.2026' })).toHaveLength(2);
  fireEvent.click(screen.getAllByRole('button', { name: '21.12.2026' })[0]);
  expect(await screen.findByRole('button', { name: '19' })).toBeDisabled();
  await act(async () => fireEvent.click(screen.getByRole('button', { name: '22' })));
  expect(screen.getAllByRole('button', { name: '22.12.2026' })).toHaveLength(2);
  fireEvent.click(screen.getAllByRole('button', { name: '22.12.2026' })[1]);
  await screen.findByRole('button', { name: '23' });
  await act(async () => fireEvent.click(screen.getByRole('button', { name: '23' })));
  expect(screen.getAllByRole('button', { name: '23.12.2026' })).toHaveLength(2);
  expect(fetchDashboardDayProjection).toHaveBeenCalledTimes(3);
});

it('aborts and discards a late response when the selected date changes', async () => {
  const old = Promise.withResolvers();
  const current = Promise.withResolvers();
  fetchDashboardDayProjection.mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise);
  const { result } = renderHook(() => useDashboardDayProjection(base));
  const signal = fetchDashboardDayProjection.mock.calls[0][0].signal;
  act(() => result.current.setProjectionDate('2026-12-22'));
  expect(signal.aborted).toBe(true);
  expect(result.current.dayScheduleMetrics).toBeNull();
  await act(async () => current.resolve(data('2026-12-22', 200)));
  await act(async () => old.resolve(data('2026-12-21', 100)));
  expect(result.current.projectedRevenueMetrics.projected_revenue_metrics.projected_revenue).toBe(200);
  expect(result.current.dayScheduleMetrics.day_schedule.date).toBe('2026-12-22');
});

it('resets the date and ignores old work after changing business or professional', async () => {
  const pending = Promise.withResolvers();
  fetchDashboardDayProjection.mockImplementation(async ({ dateISO }) => data(dateISO));
  const { result, rerender } = renderHook(useDashboardDayProjection, { initialProps: base });
  await act(async () => {});
  fetchDashboardDayProjection.mockReturnValueOnce(pending.promise);
  act(() => result.current.setProjectionDate('2026-12-28'));
  const signal = fetchDashboardDayProjection.mock.calls.at(-1)[0].signal;
  await act(async () => rerender({ ...base, businessId: 'another', partnerProfessionalId: 'other' }));
  expect(result.current.projectionDate).toBe('2026-12-21');
  expect(signal.aborted).toBe(true);
  await act(async () => pending.resolve(data('2026-12-28', 999)));
  expect(result.current.projectedRevenueMetrics.projected_revenue_metrics.projected_revenue).toBe(100);
});

it('uses central failure feedback and retries only the day projection', async () => {
  fetchDashboardDayProjection.mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce(data('2026-12-21'));
  const { result } = renderHook(() => useDashboardDayProjection(base));
  await act(async () => {});
  expect(result.current.projectionFailed).toBe(true);
  expect(result.current.dayScheduleMetrics).toBeNull();
  const [message, options] = feedback.showSectionFailure.mock.calls[0];
  expect(message.title).toBe('Agenda e receita indisponíveis');
  expect(message.successTitle).toBe('Agenda e receita atualizadas');
  let outcome;
  await act(async () => { outcome = await options.retry.run(); });
  expect(outcome).toBe(true);
  expect(result.current.projectionFailed).toBe(false);
  expect(result.current.projectedRevenueMetrics).not.toBeNull();
  expect(fetchDashboardDayProjection).toHaveBeenCalledTimes(2);
});

it('does not reuse a retry card after leaving its business', async () => {
  fetchDashboardDayProjection.mockRejectedValueOnce(new Error('network')).mockImplementation(async ({ dateISO }) => data(dateISO));
  const { rerender } = renderHook(useDashboardDayProjection, { initialProps: base });
  await act(async () => {});
  const retry = feedback.showSectionFailure.mock.calls[0][1].retry;
  await act(async () => rerender({ ...base, businessId: 'other' }));
  expect(retry.isCurrent()).toBe(false);
  expect(await retry.run()).toBeNull();
  expect(fetchDashboardDayProjection).toHaveBeenCalledTimes(2);
});

it('follows the official day across year rollover and preserves valid explicit dates', async () => {
  fetchDashboardDayProjection.mockImplementation(async ({ dateISO }) => data(dateISO));
  const { result, rerender } = renderHook(useDashboardDayProjection, { initialProps: { ...base, today: '2026-12-31' } });
  await act(async () => {});
  expect(result.current.projectionDate).toBe('2027-01-01');
  await act(async () => rerender({ ...base, today: '2027-01-01' }));
  expect(result.current.projectionDate).toBe('2027-01-02');
  await act(async () => result.current.setProjectionDate('2027-01-01'));
  await act(async () => rerender({ ...base, today: '2027-01-02' }));
  expect(result.current.projectionDate).toBe('2027-01-02');
  await act(async () => result.current.setProjectionDate('2027-01-10'));
  await act(async () => rerender({ ...base, today: '2027-01-03' }));
  expect(result.current.projectionDate).toBe('2027-01-10');
});

it('refreshes the selected date after a mutation without restoring tomorrow', async () => {
  fetchDashboardDayProjection.mockImplementation(async ({ dateISO }) => data(dateISO));
  const { result } = renderHook(() => useDashboardDayProjection(base));
  await act(async () => {});
  await act(async () => result.current.setProjectionDate('2026-12-24'));
  let outcome;
  await act(async () => { outcome = await result.current.refreshDayProjection(); });
  expect(outcome).toBe(true);
  expect(fetchDashboardDayProjection).toHaveBeenLastCalledWith(expect.objectContaining({ dateISO: '2026-12-24', professionalId: 'professional' }));
});

it('accepts day 180 and ignores day 181 without querying again', async () => {
  fetchDashboardDayProjection.mockImplementation(async ({ dateISO }) => data(dateISO));
  const { result } = renderHook(() => useDashboardDayProjection(base));
  await act(async () => {});
  expect(result.current.projectionMaxDate).toBe('2027-06-18');
  await act(async () => result.current.setProjectionDate('2027-06-18'));
  expect(result.current.projectionDate).toBe('2027-06-18');
  await act(async () => result.current.setProjectionDate('2027-06-19'));
  expect(result.current.projectionDate).toBe('2027-06-18');
  expect(fetchDashboardDayProjection).toHaveBeenCalledTimes(2);
});

it('shows the specific date notice without offering a retry for a rejected date', async () => {
  fetchDashboardDayProjection.mockRejectedValue(new Error('invalid_projection_date'));
  const { result } = renderHook(() => useDashboardDayProjection(base));
  await act(async () => {});
  expect(result.current.projectionFailed).toBe(true);
  expect(feedback.showSectionFailure).not.toHaveBeenCalled();
  expect(feedback.showCustom).toHaveBeenCalledWith(expect.objectContaining({
    title: 'Escolha outra data',
    body: 'Selecione uma data entre hoje e os próximos 180 dias para consultar a agenda e a receita prevista.',
  }));
  expect(feedback.showCustom.mock.calls[0][0].retry).toBeUndefined();
});

it('maps a date rejection during a retry to the same specific notice', async () => {
  fetchDashboardDayProjection.mockRejectedValueOnce(new Error('network')).mockRejectedValueOnce(new Error('invalid_projection_date'));
  renderHook(() => useDashboardDayProjection(base));
  await act(async () => {});
  const options = feedback.showSectionFailure.mock.calls[0][1];
  expect(await options.retry.run()).toBe(false);
  expect(options.retry.failure()).toEqual(expect.objectContaining({ title: 'Escolha outra data', retry: undefined }));
});

it('waits for the new selected date after a post-action refresh is discarded', async () => {
  const oldRefresh = Promise.withResolvers();
  const selectedDate = Promise.withResolvers();
  fetchDashboardDayProjection.mockResolvedValueOnce(data('2026-12-21'))
    .mockReturnValueOnce(oldRefresh.promise).mockReturnValueOnce(selectedDate.promise);
  const { result } = renderHook(() => useDashboardDayProjection(base));
  await act(async () => {});
  let refresh;
  let settled = false;
  act(() => { refresh = result.current.refreshDayProjection({ silent: true }).then((value) => { settled = true; return value; }); });
  act(() => result.current.setProjectionDate('2026-12-22'));
  await act(async () => oldRefresh.resolve(data('2026-12-21')));
  expect(settled).toBe(false);
  let outcome;
  await act(async () => { selectedDate.resolve(data('2026-12-22', 200)); outcome = await refresh; });
  expect(outcome).toBe(true);
  expect(result.current.dayScheduleMetrics.day_schedule.date).toBe('2026-12-22');
  expect(result.current.projectedRevenueMetrics.projected_revenue_metrics.projected_revenue).toBe(200);
  expect(fetchDashboardDayProjection).toHaveBeenCalledTimes(3);
});

it('reports a genuine failure in the replacement date request', async () => {
  const oldRefresh = Promise.withResolvers();
  const selectedDate = Promise.withResolvers();
  fetchDashboardDayProjection.mockResolvedValueOnce(data('2026-12-21'))
    .mockReturnValueOnce(oldRefresh.promise).mockReturnValueOnce(selectedDate.promise);
  const { result } = renderHook(() => useDashboardDayProjection(base));
  await act(async () => {});
  let refresh;
  act(() => { refresh = result.current.refreshDayProjection({ silent: true }); });
  act(() => result.current.setProjectionDate('2026-12-22'));
  await act(async () => oldRefresh.resolve(data('2026-12-21')));
  let outcome;
  await act(async () => { selectedDate.reject(new Error('network')); outcome = await refresh; });
  expect(outcome).toBe(false);
  expect(result.current.projectionFailed).toBe(true);
  expect(result.current.dayScheduleMetrics).toBeNull();
  expect(feedback.showSectionFailure).toHaveBeenCalled();
  expect(fetchDashboardDayProjection).toHaveBeenCalledTimes(3);
});

it('joins a newer refresh for the same date and stops after leaving its business', async () => {
  const oldRefresh = Promise.withResolvers();
  const newerRefresh = Promise.withResolvers();
  fetchDashboardDayProjection.mockResolvedValueOnce(data('2026-12-21'))
    .mockReturnValueOnce(oldRefresh.promise).mockReturnValueOnce(newerRefresh.promise)
    .mockResolvedValueOnce(data('2026-12-21', 900));
  const { result, rerender } = renderHook(useDashboardDayProjection, { initialProps: base });
  await act(async () => {});
  let first;
  let second;
  let firstSettled = false;
  act(() => {
    first = result.current.refreshDayProjection().then((value) => { firstSettled = true; return value; });
    second = result.current.refreshDayProjection();
  });
  await act(async () => oldRefresh.resolve(data('2026-12-21', 100)));
  expect(firstSettled).toBe(false);
  await act(async () => rerender({ ...base, businessId: 'other' }));
  let outcomes;
  await act(async () => { newerRefresh.resolve(data('2026-12-21', 200)); outcomes = await Promise.all([first, second]); });
  expect(outcomes).toEqual([null, null]);
  expect(result.current.projectedRevenueMetrics.projected_revenue_metrics.projected_revenue).toBe(900);
  expect(fetchDashboardDayProjection).toHaveBeenCalledTimes(4);
});
