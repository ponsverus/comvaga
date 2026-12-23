import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import FeedbackProvider from '../../src/feedback/FeedbackProvider';
import { ptBR } from '../../src/feedback/messages/ptBR';
import { useSectionLoadFeedback } from '../../src/feedback/useSectionLoadFeedback';
import { fetchAppointmentsBusiness } from '../../src/pages/dashboard/api/dashboardAppointmentsApi';
import { fetchBusinessById } from '../../src/pages/dashboard/api/dashboardBusinessApi';
import { fetchGallery } from '../../src/pages/dashboard/api/dashboardGalleryApi';
import { fetchOfficialDate } from '../../src/shared/lib/date/officialClock';
import { fetchProfessionalsWithStatus, fetchTeamProfessionals } from '../../src/pages/dashboard/api/dashboardProfessionalsApi';
import { fetchServicesFirstPages, fetchServicesPage } from '../../src/pages/dashboard/api/dashboardServicesApi';
import { useDashboardBootstrap } from '../../src/pages/dashboard/hooks/useDashboardBootstrap';
import ServicesSection from '../../src/pages/dashboard/sections/ServicesSection';

vi.mock('../../src/shared/api/supabase', () => ({ supabase: {} }));
vi.mock('../../src/entities/business/businessesApi', () => ({ fetchOwnerBusinessCount: vi.fn().mockResolvedValue(1) }));
vi.mock('../../src/pages/dashboard/api/dashboardAppointmentsApi', () => ({ fetchAppointmentsBusiness: vi.fn() }));
vi.mock('../../src/pages/dashboard/api/dashboardBusinessApi', () => ({
  fetchBusinessById: vi.fn(),
  fetchOwnerBusiness: vi.fn(),
  fetchPartnerBusinessIds: vi.fn(),
}));
vi.mock('../../src/pages/dashboard/api/dashboardGalleryApi', () => ({ fetchGallery: vi.fn() }));
vi.mock('../../src/shared/lib/date/officialClock', async (importOriginal) => ({
  ...await importOriginal(),
  fetchOfficialDate: vi.fn(),
}));
vi.mock('../../src/pages/dashboard/api/dashboardProfessionalsApi', () => ({
  fetchProfessionalsWithStatus: vi.fn(),
  fetchTeamProfessionals: vi.fn(),
}));
vi.mock('../../src/pages/dashboard/api/dashboardServicesApi', () => ({
  fetchServicesFirstPages: vi.fn(),
  fetchServicesPage: vi.fn(),
}));

const noop = () => {};
const clockSequence = ['now_sp'];

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  fetchBusinessById.mockResolvedValue({ id: 'business', owner_id: 'owner' });
  fetchGallery.mockResolvedValue({ data: [] });
  fetchOfficialDate.mockResolvedValue({ date: '2026-12-05', ts: '2026-12-05T10:00:00' });
  fetchProfessionalsWithStatus.mockResolvedValue([{ id: 'professional', status: 'active' }]);
  fetchServicesFirstPages.mockResolvedValue([]);
});

async function renderDashboard(firstPage = []) {
  const props = {
    userId: 'owner', professionalRole: 'owner', locationBusinessId: 'business',
    navigate: vi.fn(), rpcSequence: ['now_sp'], uiAlert: vi.fn(),
  };
  fetchAppointmentsBusiness.mockResolvedValueOnce(firstPage);
  const hook = renderHook((input) => useDashboardBootstrap(input), { initialProps: props });
  await waitFor(() => expect(hook.result.current.bootstrapState).toBe('ready'));
  return { ...hook, props };
}

it('impede que uma recarga mais antiga sobrescreva a agenda após salvar', async () => {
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

it('reaproveita a consulta da agenda iniciada após salvar', async () => {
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

const galleryPage = (prefix) => Array.from({ length: 13 }, (_, index) => ({ id: `${prefix}-${index}` }));
const serviceRow = (prefix, professionalId) => ({
  id: `${prefix}-service`, professional_id: professionalId, total_count: 12,
});

it('descarta páginas atrasadas da galeria e do catálogo após trocar de negócio', async () => {
  const olderGallery = Promise.withResolvers();
  const olderServices = Promise.withResolvers();
  fetchBusinessById.mockImplementation(async (id) => ({ id, owner_id: 'owner' }));
  fetchProfessionalsWithStatus.mockImplementation(async (id) => [{ id: `${id}-professional`, status: 'active' }]);
  fetchGallery.mockResolvedValueOnce({ data: galleryPage('old') }).mockReturnValueOnce(olderGallery.promise)
    .mockResolvedValueOnce({ data: [{ id: 'new-photo' }] });
  fetchServicesFirstPages
    .mockResolvedValueOnce([serviceRow('old', 'business-professional')])
    .mockResolvedValueOnce([serviceRow('new', 'other-professional')]);
  fetchServicesPage.mockReturnValueOnce(olderServices.promise);
  const { props, result, rerender } = await renderDashboard();
  await waitFor(() => expect(result.current.sections.gallery?.status).toBe('ready'));
  act(() => {
    void result.current.loadMoreGallery();
    void result.current.loadServicesPage('business-professional', 1);
    void result.current.loadServicesPage('business-professional', 1);
  });
  const gallerySignal = fetchGallery.mock.calls.at(-1)[1].signal;
  const servicesSignal = fetchServicesPage.mock.calls.at(-1)[0].signal;
  expect(fetchServicesPage).toHaveBeenCalledOnce();

  rerender({ ...props, locationBusinessId: 'other' });
  await waitFor(() => expect(result.current.galleryItems).toEqual([{ id: 'new-photo' }]));
  expect(gallerySignal.aborted).toBe(true);
  expect(servicesSignal.aborted).toBe(true);

  await act(async () => {
    olderGallery.resolve({ data: galleryPage('stale') });
    olderServices.resolve({ rows: [serviceRow('stale', 'business-professional')], totalCount: 12 });
  });
  expect(result.current.galleryItems).toEqual([{ id: 'new-photo' }]);
  expect(result.current.galleryHasMore).toBe(false);
  expect(result.current.galleryLoadingMore).toBe(false);
  expect(result.current.galleryPageFailure).toBeNull();
  expect(result.current.services.map(({ id }) => id)).toEqual(['new-service']);
  expect(Object.keys(result.current.servicePagesByProfessional)).toEqual(['other-professional']);
});

it('cancela a busca da página antiga ao substituir a primeira página do catálogo', async () => {
  const olderServices = Promise.withResolvers();
  fetchServicesFirstPages.mockResolvedValueOnce([serviceRow('old', 'professional')])
    .mockResolvedValueOnce([serviceRow('new', 'professional')]);
  fetchServicesPage.mockReturnValueOnce(olderServices.promise);
  const { result } = await renderDashboard();
  act(() => { void result.current.loadServicesPage('professional', 1); });
  await act(() => result.current.reloadServices('business', ['professional']));
  expect(fetchServicesPage.mock.calls[0][0].signal.aborted).toBe(true);
  await act(async () => olderServices.resolve({ rows: [serviceRow('stale', 'professional')], totalCount: 12 }));
  expect(result.current.services.map(({ id }) => id)).toEqual(['new-service']);
  expect(result.current.servicePagesByProfessional.professional.loadingPage).toBeNull();
});

it.each(['retorno com erro', 'timeout'])('mantém as fotos e repete o cursor após %s', async (failure) => {
  const pendingRetry = Promise.withResolvers();
  const firstPage = galleryPage('photo');
  const error = Object.assign(new Error('Consulta indisponível'), { code: 'REQUEST_TIMEOUT' });
  fetchGallery.mockResolvedValueOnce({ data: firstPage });
  if (failure === 'timeout') fetchGallery.mockRejectedValueOnce(error);
  else fetchGallery.mockResolvedValueOnce({ data: [{ id: 'invalid' }], error });
  fetchGallery.mockReturnValueOnce(pendingRetry.promise);
  fetchAppointmentsBusiness.mockResolvedValueOnce([]);

  const { result } = renderHook(() => {
    const dashboard = useDashboardBootstrap({
      userId: 'owner', professionalRole: 'owner', locationBusinessId: 'business',
      navigate: noop, rpcSequence: clockSequence, uiAlert: noop,
    });
    useSectionLoadFeedback(dashboard.galleryPageFailure, ptBR.alerts.gallery_page_failed);
    return dashboard;
  }, { wrapper: FeedbackProvider });
  await waitFor(() => expect(result.current.galleryHasMore).toBe(true));

  await act(() => result.current.loadMoreGallery());
  expect(result.current.galleryItems).toEqual(firstPage.slice(0, 12));
  expect(result.current.galleryHasMore).toBe(true);
  await act(() => result.current.loadMoreGallery());
  expect(fetchGallery).toHaveBeenCalledTimes(2);

  const card = await screen.findByRole('dialog', { name: 'Erro ao carregar mais fotos' });
  expect(within(card).getByRole('button', { name: 'Fechar', exact: true })).toBeVisible();
  fireEvent.click(within(card).getByRole('button', { name: 'Tentar novamente' }));
  expect(within(card).getByRole('button', { name: 'Carregando...' })).toBeDisabled();
  expect(fetchGallery.mock.calls[2][1].cursor).toEqual(fetchGallery.mock.calls[1][1].cursor);
  await act(async () => pendingRetry.resolve({ data: [{ id: 'recovered' }] }));
  expect(result.current.galleryItems.at(-1)).toEqual({ id: 'recovered' });
  expect(result.current.galleryHasMore).toBe(false);
  expect(result.current.galleryPageFailure).toBeNull();
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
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

it('isola duas falhas de carga e recarrega apenas a área solicitada', async () => {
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

it('preserva nome e logo quando uma recarga anterior do negócio termina por último', async () => {
  const { result } = await renderDashboard();
  const stale = Promise.withResolvers();
  const latest = { id: 'business', owner_id: 'owner', name: 'Nome novo', logo_path: 'logo-nova.webp' };
  fetchBusinessById.mockReturnValueOnce(stale.promise).mockResolvedValueOnce(latest);

  let oldReload;
  act(() => { oldReload = result.current.reloadBusiness('business'); });
  await act(async () => { expect(await result.current.reloadBusiness('business')).toBe(true); });
  await act(async () => {
    stale.resolve({ ...latest, name: 'Nome antigo' });
    expect(await oldReload).toBeNull();
  });
  expect(result.current.business).toEqual(latest);
});

it('só a primeira página mais recente da galeria substitui as fotos e invalida as buscas por páginas seguintes', async () => {
  const olderReload = Promise.withResolvers();
  const olderPage = Promise.withResolvers();
  const initialPhotos = galleryPage('original');
  const latestPhotos = galleryPage('atual');
  fetchGallery.mockResolvedValueOnce({ data: initialPhotos });
  const { result } = await renderDashboard();
  await waitFor(() => expect(result.current.galleryHasMore).toBe(true));

  fetchGallery.mockReturnValueOnce(olderPage.promise)
    .mockReturnValueOnce(olderReload.promise)
    .mockResolvedValueOnce({ data: latestPhotos });

  let oldReload;
  act(() => {
    void result.current.loadMoreGallery();
    oldReload = result.current.reloadGallery('business');
  });
  const pageSignal = fetchGallery.mock.calls[1][1].signal;
  await act(async () => { expect(await result.current.reloadGallery('business')).toBe(true); });
  expect(pageSignal.aborted).toBe(true);
  await act(async () => {
    olderReload.resolve({ data: [{ id: 'foto-antiga' }] });
    olderPage.resolve({ data: [{ id: 'pagina-antiga' }] });
    expect(await oldReload).toBeNull();
  });
  expect(result.current.galleryItems).toEqual(latestPhotos.slice(0, 12));
  expect(result.current.galleryHasMore).toBe(true);
  expect(result.current.galleryLoadingMore).toBe(false);
});

it.each(['sucesso', 'falha'])('uma falha na recarga atual mantém o perfil e descarta o resultado anterior (%s)', async (outcome) => {
  const profile = { id: 'business', owner_id: 'owner', name: 'Na tela' };
  fetchBusinessById.mockResolvedValueOnce(profile);
  const { result } = await renderDashboard();
  const stale = Promise.withResolvers();
  const error = new Error('Falha atual');
  fetchBusinessById.mockReturnValueOnce(stale.promise).mockRejectedValueOnce(error);

  let oldReload;
  act(() => { oldReload = result.current.reloadBusiness('business'); });
  await act(async () => { await expect(result.current.reloadBusiness('business')).rejects.toBe(error); });
  await act(async () => {
    if (outcome === 'sucesso') stale.resolve({ ...profile, name: 'Resposta antiga' });
    else stale.reject(new Error('Falha antiga'));
    expect(await oldReload).toBeNull();
  });
  expect(result.current.business).toEqual(profile);
});

it('mantém independentes as recargas do negócio e da galeria', async () => {
  const pendingBusiness = Promise.withResolvers();
  const profile = { id: 'business', owner_id: 'owner', name: 'Atualizado' };
  const { result } = await renderDashboard();
  fetchBusinessById.mockReturnValueOnce(pendingBusiness.promise);
  fetchGallery.mockResolvedValueOnce({ data: [{ id: 'foto' }] });

  let businessReload;
  act(() => { businessReload = result.current.reloadBusiness('business'); });
  await act(async () => { expect(await result.current.reloadGallery('business')).toBe(true); });
  await act(async () => {
    pendingBusiness.resolve(profile);
    expect(await businessReload).toBe(true);
  });
  expect(result.current.business).toEqual(profile);
  expect(result.current.galleryItems).toEqual([{ id: 'foto' }]);
});

it('confirma a recarga quando o catálogo fica vazio', async () => {
  fetchServicesFirstPages.mockResolvedValueOnce([serviceRow('old', 'professional')]).mockResolvedValueOnce([]);
  const { result } = await renderDashboard();
  await waitFor(() => expect(result.current.services.map(({ id }) => id)).toEqual(['old-service']));
  await act(async () => expect(await result.current.reloadServices('business', ['professional'])).toBe(true));
  expect(result.current.services).toEqual([]);
});

function catalog(professionals) {
  return <ServicesSection businessGroup="services" sectionTitle="Servs" btnAddLabel="Novo serv"
    professionals={professionals} servicesByProfessional={new Map()} counterSingular="serv" counterPlural="servs" emptyListMsg="Sem servs" />;
}

it('mantém pedidos na equipe mas usa somente vínculos aceitos no catálogo e na busca', async () => {
  const team = [
    { id: 'active', name: 'Ativo', status: 'active' },
    { id: 'inactive', name: 'Inativo', status: 'inactive' },
    { id: 'pending', name: 'Pedido pendente', status: 'pending' },
  ];
  fetchProfessionalsWithStatus.mockResolvedValue(team);
  const { result } = await renderDashboard();
  await waitFor(() => expect(result.current.sections.services.status).toBe('ready'));
  expect(result.current.professionals).toEqual(team);
  expect(result.current.serviceProfessionals.map(({ id }) => id)).toEqual(['active', 'inactive']);
  expect(fetchServicesFirstPages).toHaveBeenLastCalledWith({ businessId: 'business', professionalIds: ['active', 'inactive'], limit: 6 });
  await act(async () => expect(await result.current.reloadServices()).toBe(true));
  expect(fetchServicesFirstPages).toHaveBeenLastCalledWith({ businessId: 'business', professionalIds: ['active', 'inactive'], limit: 6 });
  render(catalog(result.current.serviceProfessionals));
  expect(screen.getByText('Ativo')).toBeVisible();
  expect(screen.getByText('Inativo')).toBeVisible();
  expect(screen.queryByText('Pedido pendente')).not.toBeInTheDocument();
});

it('sem aceitos, deixa de consultar o catálogo e só inclui o novo parceiro após o aval', async () => {
  fetchProfessionalsWithStatus.mockResolvedValue([{ id: 'pending', name: 'Novo parceiro', status: 'pending' }]);
  const { result } = await renderDashboard();
  await waitFor(() => expect(result.current.sections.services.status).toBe('ready'));
  expect(fetchServicesFirstPages).not.toHaveBeenCalled();
  const view = render(catalog(result.current.serviceProfessionals));
  expect(screen.queryByText('Novo parceiro')).not.toBeInTheDocument();
  fetchProfessionalsWithStatus.mockResolvedValue([{ id: 'pending', name: 'Novo parceiro', status: 'active' }]);
  await act(async () => { await result.current.reloadProfessionals('business'); });
  await act(async () => expect(await result.current.reloadServices()).toBe(true));
  expect(fetchServicesFirstPages).toHaveBeenLastCalledWith({ businessId: 'business', professionalIds: ['pending'], limit: 6 });
  view.rerender(catalog(result.current.serviceProfessionals));
  expect(screen.getByText('Novo parceiro')).toBeVisible();
  expect(screen.getByText('0 servs')).toBeVisible();
});
