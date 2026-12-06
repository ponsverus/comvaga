import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import {
  fetchAppointmentsBusiness,
  fetchBusinessById,
  fetchGallery,
  fetchOfficialDate,
  fetchProfessionalsWithStatus,
  fetchServicesFirstPages,
} from '../../src/pages/dashboard/api/dashboardApi';
import { useDashboardBootstrap } from '../../src/pages/dashboard/hooks/useDashboardBootstrap';

vi.mock('../../src/supabase', () => ({ supabase: {} }));
vi.mock('../../src/api/businessesApi', () => ({ fetchOwnerBusinessCount: vi.fn().mockResolvedValue(1) }));
vi.mock('../../src/pages/dashboard/api/dashboardApi', () => ({
  fetchAppointmentsBusiness: vi.fn(),
  fetchBusinessById: vi.fn(),
  fetchGallery: vi.fn(),
  fetchOfficialDate: vi.fn(),
  fetchOwnerBusiness: vi.fn(),
  fetchPartnerBusinessIds: vi.fn(),
  fetchProfessionalsWithStatus: vi.fn(),
  fetchServicesFirstPages: vi.fn(),
  fetchServicesPage: vi.fn(),
  fetchTeamProfessionals: vi.fn(),
}));

beforeEach(() => {
  vi.clearAllMocks();
  fetchBusinessById.mockResolvedValue({ id: 'business', owner_id: 'owner' });
  fetchGallery.mockResolvedValue({ data: [] });
  fetchOfficialDate.mockResolvedValue({ date: '2026-12-05', ts: '2026-12-05T10:00:00' });
  fetchProfessionalsWithStatus.mockResolvedValue([{ id: 'professional' }]);
  fetchServicesFirstPages.mockResolvedValue([]);
});

async function renderDashboard(firstPage = []) {
  const props = {
    userId: 'owner', professionalRole: 'owner', locationBusinessId: 'business',
    navigate: vi.fn(), rpcSequence: ['now_sp'], uiAlert: vi.fn(),
  };
  fetchAppointmentsBusiness.mockResolvedValueOnce(firstPage);
  const hook = renderHook(() => useDashboardBootstrap(props));
  await waitFor(() => expect(hook.result.current.bootstrapState).toBe('ready'));
  return hook;
}

it('impede que uma recarga mais antiga sobrescreva a agenda após uma ação', async () => {
  const { result } = await renderDashboard();
  const realtime = Promise.withResolvers();
  fetchAppointmentsBusiness
    .mockReturnValueOnce(realtime.promise)
    .mockResolvedValueOnce([{ id: 'latest' }]);

  act(() => { void result.current.reloadAppointments({ isActive: () => true }); });
  await act(async () => { await result.current.reloadAppointments({ changedAt: performance.now() }); });
  await act(async () => realtime.resolve([{ id: 'stale' }]));

  expect(result.current.appointments).toEqual([{ id: 'latest' }]);
  expect(fetchAppointmentsBusiness).toHaveBeenCalledTimes(3);
});

it('reaproveita a consulta iniciada depois que a ação foi salva', async () => {
  const { result } = await renderDashboard();
  const realtime = Promise.withResolvers();
  fetchAppointmentsBusiness.mockReturnValueOnce(realtime.promise);
  const changedAt = performance.now();
  await waitFor(() => expect(performance.now()).toBeGreaterThan(changedAt));

  act(() => {
    void result.current.reloadAppointments({ isActive: () => true });
    void result.current.reloadAppointments({ changedAt });
  });
  await act(async () => realtime.resolve([{ id: 'latest' }]));

  expect(result.current.appointments).toEqual([{ id: 'latest' }]);
  expect(fetchAppointmentsBusiness).toHaveBeenCalledTimes(2);
});

it('ignora uma página antiga da agenda quando a primeira página já foi atualizada', async () => {
  const { result } = await renderDashboard(
    Array.from({ length: 51 }, (_, index) => ({ id: `booking-${index}` }))
  );
  const olderPage = Promise.withResolvers();
  fetchAppointmentsBusiness
    .mockReturnValueOnce(olderPage.promise)
    .mockResolvedValueOnce([{ id: 'latest' }]);

  act(() => { void result.current.loadMoreAppointments(); });
  expect(result.current.appointmentsLoadingMore).toBe(true);
  await act(async () => { await result.current.reloadAppointments(); });
  await act(async () => olderPage.resolve([{ id: 'stale' }]));

  expect(result.current.appointments).toEqual([{ id: 'latest' }]);
  expect(result.current.appointmentsHasMore).toBe(false);
  expect(result.current.appointmentsLoadingMore).toBe(false);
});

it('mantém na agenda os dias atuais após a virada mesmo se a recarga falhar', async () => {
  const yesterday = { id: 'yesterday', date: '2026-12-05' };
  const today = { id: 'today', date: '2026-12-06' };
  const tomorrow = { id: 'tomorrow', date: '2026-12-07' };
  const { result } = await renderDashboard([yesterday, today, tomorrow]);
  expect(result.current.appointments).toEqual([yesterday, today, tomorrow]);

  fetchOfficialDate.mockResolvedValueOnce({ date: '2026-12-06', ts: '2026-12-06T00:00:00' });
  await act(async () => { await result.current.fetchNowFromDb(); });
  expect(result.current.appointments).toEqual([today, tomorrow]);
  expect(fetchAppointmentsBusiness).toHaveBeenCalledTimes(1);

  fetchAppointmentsBusiness.mockRejectedValueOnce(new Error('Offline'));
  await expect(result.current.reloadAppointments()).rejects.toThrow('Offline');
  expect(fetchAppointmentsBusiness).toHaveBeenLastCalledWith(expect.objectContaining({ startDate: '2026-12-06' }));
  expect(result.current.appointments).toEqual([today, tomorrow]);

  const updated = { id: 'new-booking', date: '2026-12-06' };
  fetchAppointmentsBusiness.mockResolvedValueOnce([updated, tomorrow]);
  await act(async () => { await result.current.reloadAppointments(); });
  expect(result.current.appointments).toEqual([updated, tomorrow]);
});
