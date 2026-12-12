import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import {
  fetchAppointmentsBusiness,
  fetchBusinessById,
  fetchGallery,
  fetchOfficialDate,
  fetchProfessionalsWithStatus,
  fetchServicesFirstPages,
  fetchTeamProfessionals,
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

const noop = () => {};
const clockSequence = ['now_sp'];

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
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

it('isola duas falhas de carga e recupera apenas a seção pedida', async () => {
  const failure = new Error('Consulta indisponível');
  fetchServicesFirstPages.mockRejectedValueOnce(failure).mockResolvedValueOnce([]);
  fetchAppointmentsBusiness.mockRejectedValueOnce(failure);
  fetchGallery.mockResolvedValueOnce({ data: [{ id: 'photo' }] });
  const { result } = renderHook(() => useDashboardBootstrap({
    userId: 'owner', professionalRole: 'owner', locationBusinessId: 'business',
    navigate: noop, rpcSequence: clockSequence, uiAlert: noop,
  }));

  await waitFor(() => expect(result.current.sections.appointments?.status).toBe('failed'));
  expect(result.current.bootstrapState).toBe('ready');
  expect(result.current.sections.services.status).toBe('failed');
  expect(result.current.galleryItems).toEqual([{ id: 'photo' }]);

  await act(async () => { await result.current.sections.services.retry(); });
  expect(result.current.sections.services.status).toBe('ready');
  expect(result.current.sections.appointments.status).toBe('failed');
  expect(fetchAppointmentsBusiness).toHaveBeenCalledOnce();
  expect(fetchGallery).toHaveBeenCalledOnce();
});

it.each(['error', 'rejection'])('isola falha na galeria (%s) mantendo a agenda', async (mode) => {
  const failure = new Error('Galeria indisponível');
  if (mode === 'error') fetchGallery.mockResolvedValueOnce({ data: [], error: failure });
  else fetchGallery.mockRejectedValueOnce(failure);
  fetchGallery.mockResolvedValueOnce({ data: [{ id: 'recovered' }] });
  const { result } = await renderDashboard([{ id: 'booking' }]);

  expect(result.current.sections.gallery.status).toBe('failed');
  expect(result.current.appointments).toEqual([{ id: 'booking' }]);
  await act(async () => { await result.current.sections.gallery.retry(); });
  expect(result.current.galleryItems).toEqual([{ id: 'recovered' }]);
  expect(fetchAppointmentsBusiness).toHaveBeenCalledOnce();
});

it('isola a consulta da equipe sem perder o vínculo ou a agenda do parceiro', async () => {
  fetchProfessionalsWithStatus.mockResolvedValueOnce([
    { id: 'partner-profile', user_id: 'partner', status: 'active' },
  ]);
  fetchTeamProfessionals.mockRejectedValueOnce(new Error('Equipe indisponível'))
    .mockResolvedValueOnce([{ id: 'colleague' }]);
  fetchAppointmentsBusiness.mockResolvedValueOnce([{ id: 'booking' }]);
  const { result } = renderHook(() => useDashboardBootstrap({
    userId: 'partner', professionalRole: 'partner', locationBusinessId: 'business',
    navigate: noop, rpcSequence: clockSequence, uiAlert: noop,
  }));
  await waitFor(() => expect(result.current.sections.professionals?.status).toBe('failed'));

  expect(result.current.bootstrapState).toBe('ready');
  expect(result.current.partnerProfessional.id).toBe('partner-profile');
  expect(result.current.appointments).toEqual([{ id: 'booking' }]);
  await act(async () => { await result.current.sections.professionals.retry(); });
  expect(result.current.teamProfessionals).toEqual([{ id: 'colleague' }]);
  expect(fetchAppointmentsBusiness).toHaveBeenCalledOnce();
  expect(fetchGallery).not.toHaveBeenCalled();
});

it('mantém a galeria da tela quando a recarga pós-upload retorna um erro', async () => {
  const photo = { id: 'saved', path: 'existing.webp' };
  fetchGallery.mockResolvedValueOnce({ data: [photo] });
  const { result } = await renderDashboard();
  await waitFor(() => expect(result.current.galleryItems).toEqual([photo]));
  const error = new Error('Falha na consulta');
  fetchGallery.mockResolvedValueOnce({ data: [], error });
  await act(async () => { await expect(result.current.reloadGallery('business')).rejects.toBe(error); });
  expect(result.current.galleryItems).toEqual([photo]);
});
