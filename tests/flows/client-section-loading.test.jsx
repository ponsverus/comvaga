import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import ClientArea from '../../src/pages/ClientArea';
import FeedbackProvider from '../../src/feedback/FeedbackProvider';
import { dismissFeedback, getFeedbackState } from '../../src/feedback/feedbackStore';

const api = vi.hoisted(() => ({
  fetchClientProfile: vi.fn(),
  fetchCurrentClientId: vi.fn(),
  fetchClientAppointments: vi.fn(),
  fetchClientFavorites: vi.fn(),
  fetchReviewedBookings: vi.fn(),
}));

vi.mock('../../src/supabase', () => ({
  supabase: {
    channel: () => ({ on() { return this; }, subscribe() { return this; } }),
    removeChannel: vi.fn(),
  },
}));
vi.mock('../../src/pages/clientArea/api/clientAreaApi', () => api);
vi.mock('../../src/utils/appointmentPdf', () => ({
  createHistoryPdfFile: vi.fn(), shareHistoryPdf: vi.fn(), loadHistoryPdfRenderer: async () => ({}),
}));

const booking = { id: 'booking', status: 'completed', date: '2026-12-08', business_name: 'Agenda de teste' };
const favorite = { id: 'favorite', favorite_type: 'business', business_name: 'Favorito de teste', business_slug: 'teste' };
const unavailable = new Error('Consulta indisponível');

function renderClient() {
  return render(
    <MemoryRouter>
      <FeedbackProvider>
        <ClientArea user={{ id: 'user' }} />
      </FeedbackProvider>
    </MemoryRouter>
  );
}

function closeWarning(dialog) {
  fireEvent.click(within(dialog).getByRole('button', { name: 'Fechar', exact: true }));
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  api.fetchClientProfile.mockResolvedValue({ name: 'Cliente de teste' });
  api.fetchCurrentClientId.mockResolvedValue('client');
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
  expect(api.fetchCurrentClientId).toHaveBeenCalledOnce();
  expect(api.fetchClientProfile).toHaveBeenCalledOnce();
});

it('mantém o atendimento visível e libera Depoimento quando a checagem se recupera em silêncio', async () => {
  api.fetchReviewedBookings.mockRejectedValueOnce(unavailable).mockRejectedValueOnce(unavailable);
  renderClient();
  const warning = await screen.findByRole('dialog', { name: 'Avaliações indisponíveis' });
  expect(screen.getByText('Agenda de teste')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Depoimento' })).not.toBeInTheDocument();

  fireEvent.click(within(warning).getByRole('button', { name: 'Tentar novamente' }));
  fireEvent.click(await within(warning).findByRole('button', { name: 'Próxima' }));
  expect(within(warning).getByText(/Ainda não foi possível/)).toBeVisible();
  fireEvent.click(within(warning).getByRole('button', { name: 'Tentar novamente' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(screen.getByRole('button', { name: 'Depoimento' })).toBeVisible();
  expect(api.fetchClientAppointments).toHaveBeenCalledOnce();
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
