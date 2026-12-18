import { useDashboardDayProjection } from '../../src/pages/dashboard/hooks/useDashboardDayProjection';
import { fetchDashboardDayProjection } from '../../src/pages/dashboard/api/dashboardReportingApi';
import { useFeedback } from '../../src/feedback/useFeedback';
import { dismissFeedback, getFeedbackState } from '../../src/feedback/feedbackStore';
import { ptBR } from '../../src/feedback/messages/ptBR';
import { act, renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { useDashboardProfessionalMutations } from '../../src/pages/dashboard/hooks/useDashboardProfessionalMutations';
import { updateProfessionalWithAvailability } from '../../src/pages/dashboard/api/dashboardProfessionalsApi';

vi.mock('../../src/pages/dashboard/api/dashboardReportingApi', () => ({ fetchDashboardDayProjection: vi.fn() }));

vi.mock('../../src/pages/dashboard/api/dashboardProfessionalsApi', () => ({
  updateProfessionalWithAvailability: vi.fn().mockResolvedValue({ ok: true }),
}));

it('refreshes metrics after saving availability and retries only the failed metrics read', async () => {
  const refreshOverview = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  const reloadProfessionals = vi.fn().mockResolvedValue([{ id: 'professional' }]);
  const refreshSavedAction = vi.fn();
  const props = {
    business: { id: 'business', owner_id: 'owner' },
    getActionScope: () => () => true,
    checkProfessionalAccess: async () => true,
    refreshSavedAction, refreshOverview, reloadProfessionals,
    formProfessional: { name: 'Nome', availability: [{ day_of_week: 1, is_active: true, start_time: '08:00', end_time: '17:00' }] },
    editingProfessionalId: 'professional',
    setShowEditProfessional: vi.fn(), setEditingProfessionalId: vi.fn(), uiAlert: vi.fn(),
  };
  const { result } = renderHook(() => useDashboardProfessionalMutations(props));
  await act(async () => result.current.updateProfessional({ preventDefault() {} }));
  expect(updateProfessionalWithAvailability).toHaveBeenCalledTimes(1);
  const refresh = refreshSavedAction.mock.calls[0][0].refresh;
  expect(await refresh()).toBe(false);
  expect(await refresh()).toBe(true);
  expect(reloadProfessionals).toHaveBeenCalledTimes(1);
  expect(refreshOverview).toHaveBeenCalledTimes(2);
  expect(updateProfessionalWithAvailability).toHaveBeenCalledTimes(1);
});

it.each([true, false])('preserves post-action feedback when the other overview result is %s', async (overviewResult) => {
  while (getFeedbackState().open) dismissFeedback();
  const previous = Promise.withResolvers();
  const current = Promise.withResolvers();
  const data = (date) => ({ dayScheduleMetrics: { day_schedule: { date } }, projectedRevenueMetrics: { projected_revenue_metrics: { date } } });
  fetchDashboardDayProjection.mockResolvedValueOnce(data('2026-12-21')).mockReturnValueOnce(previous.promise).mockReturnValueOnce(current.promise);
  const { result } = renderHook(() => {
    const projection = useDashboardDayProjection({ businessId: 'business', partnerProfessionalId: 'professional', today: '2026-12-20' });
    const feedback = useFeedback();
    return { ...projection, afterSavedAction: () => feedback.refreshAfterAction({
      successKey: 'dashboard.professional_updated',
      errorKey: 'alerts.action_refresh_failed',
      refreshSuccessKey: 'alerts.action_refresh_succeeded',
      isCurrent: () => true,
      params: { data: ptBR.alerts.action_refresh_targets.overview },
      refresh: async () => {
        const outcomes = await Promise.all([Promise.resolve(overviewResult), projection.refreshDayProjection({ silent: true })]);
        return outcomes.every((value) => value === true);
      },
    }) };
  });
  await act(async () => {});
  let action;
  act(() => { action = result.current.afterSavedAction(); });
  act(() => dismissFeedback());
  expect(getFeedbackState().open).toBe(false);
  act(() => result.current.setProjectionDate('2026-12-22'));
  await act(async () => current.resolve(data('2026-12-22')));
  await act(async () => { previous.resolve(data('2026-12-21')); await action; });
  expect(result.current.dayScheduleMetrics.day_schedule.date).toBe('2026-12-22');
  expect(getFeedbackState().open).toBe(!overviewResult);
  if (!overviewResult) expect(getFeedbackState().payload.title).toBe(ptBR.alerts.action_refresh_failed.title);
  expect(fetchDashboardDayProjection).toHaveBeenCalledTimes(3);
  while (getFeedbackState().open) dismissFeedback();
  fetchDashboardDayProjection.mockClear();
});
