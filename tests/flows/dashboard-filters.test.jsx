import { act, renderHook } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { fetchAppointmentsBusiness } from '../../src/pages/dashboard/api/dashboardAppointmentsApi';
import { fetchClientsDashboard, fetchDashboardOverview } from '../../src/pages/dashboard/api/dashboardReportingApi';
import { useDashboardClients } from '../../src/pages/dashboard/hooks/useDashboardClients';
import { useDashboardHistory } from '../../src/pages/dashboard/hooks/useDashboardHistory';
import { useDashboardMetrics } from '../../src/pages/dashboard/hooks/useDashboardMetrics';
import { useDashboardTabs } from '../../src/pages/dashboard/hooks/useDashboardTabs';
import { useDashboardForms } from '../../src/pages/dashboard/hooks/useDashboardForms';
import { HISTORY_PAGE_SIZE } from '../../src/pages/dashboard/rules/appointmentRules';

vi.mock('../../src/pages/dashboard/api/dashboardAppointmentsApi', () => ({ fetchAppointmentsBusiness: vi.fn() }));
vi.mock('../../src/pages/dashboard/api/dashboardReportingApi', () => ({
  fetchClientsDashboard: vi.fn(),
  fetchDashboardOverview: vi.fn(),
}));
vi.mock('../../src/feedback/useFeedback', () => ({ useFeedback: () => ({}) }));

beforeEach(() => {
  vi.resetAllMocks();
});

it('ignora um carregamento de clientes anterior ao trocar de negócio', async () => {
  const prior = Promise.withResolvers();
  const current = Promise.withResolvers();
  fetchClientsDashboard.mockReturnValueOnce(prior.promise).mockReturnValueOnce(current.promise);
  const { result, rerender } = renderHook(({ businessId }) => useDashboardClients({ businessId }), {
    initialProps: { businessId: 'first' },
  });
  expect(result.current.clientsLoading).toBe(true);

  rerender({ businessId: 'second' });
  await act(async () => current.resolve([{ client_id: 'current' }]));
  await act(async () => prior.resolve([{ client_id: 'prior' }]));

  expect(result.current.clientsLoading).toBe(false);
  expect(result.current.clients).toEqual([{ client_id: 'current' }]);
});

it('ignora uma página atrasada do histórico depois de mudar o dia', async () => {
  const previousPage = Promise.withResolvers();
  const firstPage = Array.from({ length: HISTORY_PAGE_SIZE + 1 }, (_, index) => ({ id: `prior-${index}` }));
  fetchAppointmentsBusiness
    .mockResolvedValueOnce(firstPage)
    .mockReturnValueOnce(previousPage.promise)
    .mockResolvedValueOnce([{ id: 'current' }]);
  const { result } = renderHook(() => useDashboardHistory({
    businessId: 'business', today: '2026-11-16', partnerProfessionalId: 'professional',
  }));
  await act(async () => {});
  expect(result.current.historyHasMore).toBe(true);
  act(() => { void result.current.loadMoreHistory(); });
  expect(result.current.historyLoadingMore).toBe(true);

  await act(async () => result.current.setHistoryData('2026-11-17'));
  await act(async () => previousPage.resolve([{ id: 'old-page' }]));

  expect(fetchAppointmentsBusiness).toHaveBeenLastCalledWith(expect.objectContaining({
    businessId: 'business', startDate: '2026-11-17', endDate: '2026-11-17',
    professionalIds: ['professional'], cursor: null,
  }));
  expect(result.current.appointmentsHistory).toEqual([{ id: 'current' }]);
  expect(result.current.historyLoadingMore).toBe(false);
});

it('mantém as métricas do filtro mais recente quando uma consulta anterior responde depois', async () => {
  const prior = Promise.withResolvers();
  const current = Promise.withResolvers();
  fetchDashboardOverview.mockReturnValueOnce(prior.promise).mockReturnValueOnce(current.promise);
  const { result, rerender } = renderHook(({ date }) => useDashboardMetrics({
    businessId: 'business', today: '2026-11-16', revenueByDate: date, revenueByMonth: date.slice(0, 7),
  }), { initialProps: { date: '2026-11-16' } });
  expect(result.current.dailyMetricsLoading).toBe(true);

  rerender({ date: '2026-10-15' });
  expect(result.current.dailyMetricsLoading).toBe(true);
  expect(fetchDashboardOverview).toHaveBeenLastCalledWith(expect.objectContaining({
    revenueDateISO: '2026-10-15', period: '2026-10',
  }));
  await act(async () => current.resolve({ metricsDay: { revenue: 200 } }));
  await act(async () => prior.resolve({ metricsDay: { revenue: 100 } }));

  expect(result.current.dailyMetricsLoading).toBe(false);
  expect(result.current.metricsDay).toEqual({ revenue: 200 });
});

it('mantém o resultado do novo filtro quando a recarga em segundo plano falha', async () => {
  const filterLoad = Promise.withResolvers();
  const backgroundLoad = Promise.withResolvers();
  const showError = vi.fn();
  fetchDashboardOverview
    .mockResolvedValueOnce({ metricsDay: { revenue: 100 } })
    .mockReturnValueOnce(filterLoad.promise)
    .mockReturnValueOnce(backgroundLoad.promise);

  const { result, rerender } = renderHook(({ date }) => useDashboardMetrics({
    businessId: 'business',
    today: '2026-11-16',
    revenueByDate: date,
    revenueByMonth: date.slice(0, 7),
    onLoadError: showError,
  }), { initialProps: { date: '2026-11-16' } });
  await act(async () => {});

  rerender({ date: '2026-10-15' });
  act(() => { void result.current.refreshOverview(); });
  expect(fetchDashboardOverview).toHaveBeenCalledTimes(2);

  await act(async () => filterLoad.resolve({ metricsDay: { revenue: 200 } }));
  expect(fetchDashboardOverview).toHaveBeenCalledTimes(3);
  expect(fetchDashboardOverview).toHaveBeenLastCalledWith(expect.objectContaining({
    revenueDateISO: '2026-10-15', period: '2026-10',
  }));
  expect(result.current.dailyMetricsLoading).toBe(false);
  expect(result.current.metricsDay).toEqual({ revenue: 200 });

  await act(async () => backgroundLoad.reject(new Error('Failed to load overview')));
  expect(result.current.metricsDay).toEqual({ revenue: 200 });
  expect(showError).not.toHaveBeenCalled();
});

it('descarta o resultado de uma recarga em segundo plano ao trocar de negócio', async () => {
  const prior = Promise.withResolvers();
  fetchDashboardOverview
    .mockReturnValueOnce(prior.promise)
    .mockResolvedValueOnce({ metricsDay: { revenue: 200 } });
  const { result, rerender } = renderHook(({ businessId }) => useDashboardMetrics({
    businessId, today: '2026-11-16', revenueByDate: '2026-11-16', revenueByMonth: '2026-11',
  }), { initialProps: { businessId: 'first' } });

  act(() => { void result.current.refreshOverview(); });
  rerender({ businessId: 'second' });
  await act(async () => prior.resolve({ metricsDay: { revenue: 100 } }));

  expect(fetchDashboardOverview).toHaveBeenCalledTimes(2);
  expect(result.current.metricsDay).toEqual({ revenue: 200 });
});

it('mostra o dia atual ao abrir o histórico e preserva a data escolhida pelo usuário', async () => {
  fetchAppointmentsBusiness.mockResolvedValue([]);
  const { result, rerender } = renderHook(({ today, isVisible }) => useDashboardHistory({
    businessId: 'business', partnerProfessionalId: 'professional', today, isVisible,
  }), { initialProps: { today: '2026-12-31', isVisible: false } });
  await act(async () => {});

  rerender({ today: '2027-01-01', isVisible: false });
  expect(fetchAppointmentsBusiness).toHaveBeenCalledTimes(1);
  await act(async () => rerender({ today: '2027-01-01', isVisible: true }));
  expect(result.current.historyData).toBe('2027-01-01');
  expect(fetchAppointmentsBusiness).toHaveBeenLastCalledWith(expect.objectContaining({
    startDate: '2027-01-01', endDate: '2027-01-01',
  }));

  await act(async () => result.current.setHistoryData('2026-11-16'));
  rerender({ today: '2027-01-02', isVisible: true });
  expect(result.current.historyData).toBe('2026-11-16');
  expect(fetchAppointmentsBusiness).toHaveBeenCalledTimes(3);
});

it('respeita as abas da rota e limpa o contador ao abrir os agendamentos', () => {
  const initialProps = {
    location: { key: 'initial', state: { activeTab: 'plans' }, search: '?tab=history' },
    isOwner: true,
    isPartner: false,
  };
  const { result, rerender } = renderHook(useDashboardTabs, { initialProps });
  expect(result.current.activeTab).toBe('plans');

  rerender({
    location: { key: 'other', search: '?tab=history' },
    isOwner: false,
    isPartner: true,
  });
  expect(result.current.activeTab).toBe('history');
  expect(result.current.tabs).not.toContain('plans');

  act(() => result.current.setNotifAppointments(3));
  act(() => result.current.selectTab('appointments'));
  expect(result.current.activeTab).toBe('appointments');
  expect(result.current.notifAppointments).toBe(0);
});

it('preenche o formulário do negócio atual sem levar o rascunho do negócio anterior', () => {
  const first = { id: 'first', name: 'Primeiro negócio', announcement: 'Primeiro aviso' };
  const { result, rerender } = renderHook(useDashboardForms, { initialProps: first });
  expect(result.current.formInfo.name).toBe('Primeiro negócio');

  act(() => result.current.setFormInfo((draft) => ({ ...draft, name: 'Rascunho' })));
  rerender(first);
  expect(result.current.formInfo.name).toBe('Rascunho');

  rerender({ id: 'second', name: 'Negócio atual', theme: 'light' });
  expect(result.current.formInfo).toMatchObject({ name: 'Negócio atual', theme: 'light', announcement: '' });
});
