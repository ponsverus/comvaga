import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import ClientArea from '../../src/pages/clientArea/ClientArea';
import { PAGE_SIZE } from '../../src/pages/clientArea/activityPagination';
import FeedbackProvider from '../../src/feedback/FeedbackProvider';
import { ptBR } from '../../src/feedback/messages/ptBR.js';
import { dismissFeedback, getFeedbackState } from '../../src/feedback/feedbackStore';

const api = vi.hoisted(() => ({
  fetchClientProfile: vi.fn(),
  fetchClientAppointments: vi.fn(),
  fetchClientFavorites: vi.fn(),
  fetchReviewedBookings: vi.fn(),
}));

const fetchCurrentClientId = vi.hoisted(() => vi.fn());
vi.mock('../../src/entities/client/clientsApi', () => ({ fetchCurrentClientId }));
vi.mock('../../src/shared/api/supabase', () => ({
  supabase: {
    channel: () => ({ on() { return this; }, subscribe() { return this; } }),
    removeChannel: vi.fn(),
  },
}));
vi.mock('../../src/pages/clientArea/api/clientAreaApi', () => api);
vi.mock('../../src/features/appointments/appointmentPdf', () => ({
  createHistoryPdfFile: vi.fn(), shareHistoryPdf: vi.fn(), loadHistoryPdfRenderer: async () => ({}),
}));

const booking = { id: 'booking', status: 'completed', date: '2026-12-08', business_name: 'Agenda de teste' };
const favorite = { id: 'favorite', favorite_type: 'business', business_name: 'Favorito de teste', business_slug: 'teste' };
const unavailable = new Error('Consulta indisponível');

function clientView(userId) {
  return (
    <MemoryRouter>
      <FeedbackProvider>
        <ClientArea user={{ id: userId }} />
      </FeedbackProvider>
    </MemoryRouter>
  );
}

function renderClient() {
  return render(clientView('user'));
}

function closeWarning(dialog) {
  fireEvent.click(within(dialog).getByRole('button', { name: 'Fechar', exact: true }));
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  api.fetchClientProfile.mockResolvedValue({ name: 'Cliente de teste' });
  fetchCurrentClientId.mockResolvedValue('client');
  api.fetchClientAppointments.mockResolvedValue([booking]);
  api.fetchClientFavorites.mockResolvedValue([favorite]);
  api.fetchReviewedBookings.mockResolvedValue([]);
});

afterEach(() => {
  while (getFeedbackState().open) dismissFeedback();
});

it('registra duas falhas na abertura e só repete a consulta da aba solicitada', async () => {
  const retry = Promise.withResolvers();
  api.fetchClientAppointments.mockRejectedValueOnce(unavailable).mockReturnValueOnce(retry.promise);
  api.fetchClientFavorites.mockRejectedValueOnce(unavailable);
  renderClient();

  const warning = await screen.findByRole('dialog', { name: 'Agendamentos indisponíveis' });
  expect(api.fetchClientFavorites).toHaveBeenCalledOnce();
  fireEvent.click(within(warning).getByRole('button', { name: 'Tentar novamente' }));
  expect(within(warning).getByRole('button', { name: 'Carregando...' })).toBeDisabled();
  closeWarning(warning);
  expect(screen.getByRole('status')).toHaveTextContent('Agendamentos indisponíveis');

  await act(async () => retry.resolve([booking]));
  const success = await screen.findByRole('dialog', { name: 'Agendamentos atualizados' });
  expect(success.querySelector('.bg-white')).not.toBeNull();
  expect(getFeedbackState().payload).toMatchObject({ variant: 'success', screen: 'light' });
  expect(screen.getByText('Agenda de teste')).toBeInTheDocument();
  expect(within(success).queryByRole('button', { name: 'Anterior' })).not.toBeInTheDocument();
  fireEvent.click(within(success).getByRole('button', { name: 'OK' }));
  fireEvent.click(screen.getAllByRole('button', { name: 'Favoritos' }).at(-1));

  const favoritesWarning = await screen.findByRole('dialog', { name: 'Favoritos indisponíveis' });
  expect(api.fetchClientFavorites).toHaveBeenCalledOnce();
  fireEvent.click(within(favoritesWarning).getByRole('button', { name: 'Tentar novamente' }));
  fireEvent.click(await within(favoritesWarning).findByRole('button', { name: 'Próxima' }));
  expect(screen.getByRole('dialog', { name: 'Favoritos atualizados' })).toBeVisible();
  expect(screen.getByText('Favorito de teste')).toBeInTheDocument();
  expect(api.fetchClientAppointments).toHaveBeenCalledTimes(2);
  expect(api.fetchClientFavorites).toHaveBeenCalledTimes(2);
  expect(fetchCurrentClientId).toHaveBeenCalledOnce();
  expect(api.fetchClientProfile).toHaveBeenCalledOnce();
});

it('mantém o atendimento visível e libera Depoimento quando a checagem se recupera em silêncio', async () => {
  api.fetchReviewedBookings.mockRejectedValueOnce(unavailable).mockRejectedValueOnce(unavailable);
  renderClient();
  const warning = await screen.findByRole('dialog', { name: ptBR.clientArea.section_load_errors.reviews.title });
  expect(screen.getByText('Agenda de teste')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Depoimento' })).not.toBeInTheDocument();

  fireEvent.click(within(warning).getByRole('button', { name: 'Tentar novamente' }));
  fireEvent.click(await within(warning).findByRole('button', { name: 'Próxima' }));
  expect(within(warning).getByText(ptBR.alerts.section_refresh_failed.body)).toBeVisible();
  fireEvent.click(within(warning).getByRole('button', { name: 'Tentar novamente' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(screen.getByRole('button', { name: 'Depoimento' })).toBeVisible();
  expect(api.fetchClientAppointments).toHaveBeenCalledOnce();
});

it('descarta a checagem de depoimentos da conta anterior durante a troca de conta', async () => {
  const previous = Promise.withResolvers();
  const current = Promise.withResolvers();
  const currentBooking = { ...booking, id: 'new-booking', business_name: 'Agenda da conta atual' };
  fetchCurrentClientId.mockResolvedValueOnce('client').mockResolvedValueOnce('new-client');
  api.fetchClientAppointments.mockResolvedValueOnce([booking]).mockResolvedValueOnce([currentBooking]);
  api.fetchReviewedBookings.mockReturnValueOnce(previous.promise).mockReturnValueOnce(current.promise);

  const { rerender } = renderClient();
  await waitFor(() => expect(api.fetchReviewedBookings).toHaveBeenCalledWith([booking.id]));

  rerender(clientView('new-user'));
  expect(await screen.findByText(currentBooking.business_name)).toBeVisible();
  expect(api.fetchReviewedBookings).toHaveBeenLastCalledWith([currentBooking.id]);

  await act(async () => previous.reject(unavailable));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Depoimento' })).not.toBeInTheDocument();

  await act(async () => current.resolve([]));
  expect(screen.getByRole('button', { name: 'Depoimento' })).toBeVisible();
});

it('carrega a agenda mesmo sem os dados editáveis do perfil', async () => {
  api.fetchClientProfile.mockRejectedValueOnce(unavailable);
  renderClient();
  expect(await screen.findByText('Agenda de teste')).toBeVisible();
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  fireEvent.click(screen.getAllByRole('button', { name: 'Dados' }).at(-1));
  const warning = await screen.findByRole('dialog', { name: 'Dados do perfil indisponíveis' });
  expect(screen.getByPlaceholderText('Nome do perfil')).toHaveAttribute('readonly');
  fireEvent.click(within(warning).getByRole('button', { name: 'Tentar novamente' }));
  await waitFor(() => expect(screen.getByPlaceholderText('Nome do perfil')).toHaveValue('Cliente de teste'));
  expect(api.fetchClientAppointments).toHaveBeenCalledOnce();
  expect(api.fetchClientProfile).toHaveBeenCalledTimes(2);
});

const favoritePage = Array.from({ length: PAGE_SIZE + 1 }, (_, index) => ({
  ...favorite, id: `favorite-${index}`, business_name: `Favorito inicial ${index}`,
}));

it('descarta a página de favoritos da conta anterior e permite carregar na conta atual', async () => {
  const olderPage = Promise.withResolvers();
  fetchCurrentClientId.mockResolvedValueOnce('client').mockResolvedValueOnce('new-client');
  api.fetchClientFavorites.mockResolvedValueOnce(favoritePage).mockReturnValueOnce(olderPage.promise)
    .mockResolvedValueOnce(favoritePage.map((row) => ({ ...row, business_name: 'Favorito da conta atual' })))
    .mockResolvedValueOnce([{ ...favorite, business_name: 'Próximo da conta atual' }]);

  const { rerender } = renderClient();
  await screen.findByText('Agenda de teste');
  fireEvent.click(screen.getAllByRole('button', { name: 'Favoritos' }).at(-1));
  fireEvent.click(await screen.findByRole('button', { name: 'Carregar mais' }));
  const olderSignal = api.fetchClientFavorites.mock.calls[1][0].signal;

  rerender(clientView('new-user'));
  await screen.findAllByText('Favorito da conta atual');
  expect(olderSignal.aborted).toBe(true);
  await act(async () => olderPage.resolve([{ ...favorite, business_name: 'Resposta antiga' }]));
  expect(screen.queryByText('Resposta antiga')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Carregar mais' }));
  expect(await screen.findByText('Próximo da conta atual')).toBeVisible();
});

it('mantém os favoritos visíveis e repete a mesma página pelo Feedback', async () => {
  const retry = Promise.withResolvers();
  api.fetchClientFavorites.mockResolvedValueOnce(favoritePage)
    .mockRejectedValueOnce(unavailable).mockReturnValueOnce(retry.promise);
  renderClient();

  await screen.findByText('Agenda de teste');
  fireEvent.click(screen.getAllByRole('button', { name: 'Favoritos' }).at(-1));
  fireEvent.click(await screen.findByRole('button', { name: 'Carregar mais' }));
  const card = await screen.findByRole('dialog', { name: 'Erro ao carregar mais favoritos' });
  expect(screen.getByText('Favorito inicial 0')).toBeVisible();

  fireEvent.click(within(card).getByRole('button', { name: 'Tentar novamente' }));
  expect(within(card).getByRole('button', { name: 'Carregando...' })).toBeDisabled();
  expect(api.fetchClientFavorites.mock.calls[2][0].cursor).toEqual(api.fetchClientFavorites.mock.calls[1][0].cursor);
  await act(async () => retry.resolve([favorite]));
  expect(screen.getByText('Favorito de teste')).toBeVisible();
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});
