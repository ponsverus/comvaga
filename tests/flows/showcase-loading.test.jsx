import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { beforeEach, expect, it, vi } from 'vitest';
import Showcase from '../../src/pages/Showcase';

const api = vi.hoisted(() => ({
  profile: vi.fn(),
  gallery: vi.fn(),
  reviews: vi.fn(),
  professionals: vi.fn(),
  services: vi.fn(),
}));
vi.mock('../../src/supabase', () => ({ supabase: {} }));
vi.mock('../../src/pages/showcase/api/showcaseApi', () => ({
  getPublicUrl: (_bucket, path) => path ? `https://comvaga.test/${path}` : '',
  fetchOfficialDate: async () => ({ date: '2026-12-10' }),
  fetchShowcaseBusinessBySlug: api.profile,
  fetchShowcaseProfessionals: api.professionals,
  fetchShowcaseServicesFirstPages: api.services,
  fetchShowcaseGallery: api.gallery,
  fetchShowcaseReviews: api.reviews,
  fetchBusinessBookingAvailability: vi.fn(),
  fetchShowcaseServicesPage: vi.fn(),
  fetchShowcaseServiceById: vi.fn(),
  createBusinessReview: vi.fn(),
  fetchCurrentClientId: vi.fn(),
  fetchBusinessFavorite: vi.fn(),
}));

function loadStorefront() {
  render(
    <MemoryRouter initialEntries={['/v/teste']}>
      <Routes><Route path="/v/:slug" element={<Showcase />} /></Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  api.profile.mockResolvedValue({
    id: 'business', slug: 'teste', name: 'Vitrine Teste', theme: 'light',
    business_type: 'Educação', business_group: 'classes',
  });
  api.professionals.mockResolvedValue([{ id: 'professional', name: 'Ana' }]);
  api.services.mockResolvedValue([]);
  api.gallery.mockResolvedValue([]);
  api.reviews.mockResolvedValue([]);
});

it('abre o card no tema da Vitrine e carrega as fotos se a nova tentativa terminar após fechar', async () => {
  let resolveGallery;
  const pending = new Promise((resolve) => { resolveGallery = resolve; });
  api.gallery.mockRejectedValueOnce(new Error('indisponível')).mockReturnValueOnce(pending);
  loadStorefront();
  const card = await screen.findByRole('dialog', { name: 'Galeria indisponível' });
  const retry = within(card).getByRole('button', { name: 'Tentar novamente' });
  expect(retry).toHaveClass('uppercase', 'bg-vprimary');
  expect(card.closest('.showcase-light')).not.toBeNull();
  expect(await screen.findByRole('heading', { name: 'Aulas' })).toBeInTheDocument();

  fireEvent.click(retry);
  const busy = within(card).getByRole('button', { name: 'Carregando...' });
  expect(busy).toBeDisabled();
  fireEvent.click(busy);
  expect(api.gallery).toHaveBeenCalledTimes(2);

  fireEvent.click(within(card).getByRole('button', { name: 'Fechar', exact: true }));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  await act(async () => resolveGallery([{ id: 'photo', path: 'foto.webp' }]));
  expect(await screen.findByRole('button', { name: 'Ampliar imagem 1 da galeria' })).toBeInTheDocument();
  expect(api.profile).toHaveBeenCalledTimes(1);
  expect(api.services).toHaveBeenCalledTimes(1);
});

it('permite fechar durante a tentativa e mantém o card fechado se a consulta falhar', async () => {
  let rejectGallery;
  api.gallery.mockRejectedValueOnce(new Error('indisponível')).mockImplementationOnce(
    () => new Promise((_resolve, reject) => { rejectGallery = reject; }),
  );
  loadStorefront();
  const card = await screen.findByRole('dialog', { name: 'Galeria indisponível' });
  fireEvent.click(within(card).getByRole('button', { name: 'Tentar novamente' }));
  fireEvent.click(within(card).getByRole('button', { name: 'Fechar', exact: true }));
  await act(async () => rejectGallery(new Error('indisponível')));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(api.gallery).toHaveBeenCalledTimes(2);
});

it('busca galeria e depoimentos antes dos profissionais e só consulta serviços após receber os IDs', async () => {
  let resolveProfessionals;
  api.professionals.mockImplementation(
    () => new Promise((resolve) => { resolveProfessionals = resolve; }),
  );
  api.gallery.mockResolvedValue([{ id: 'photo', path: 'foto.webp' }]);
  api.services.mockRejectedValueOnce(new Error('indisponível'));
  loadStorefront();

  expect(await screen.findByRole('button', { name: 'Ampliar imagem 1 da galeria' })).toBeInTheDocument();
  expect(api.reviews).toHaveBeenCalledOnce();
  expect(api.services).not.toHaveBeenCalled();

  await act(async () => resolveProfessionals([{ id: 'professional', name: 'Ana' }]));
  const card = await screen.findByRole('dialog', { name: 'Aulas indisponíveis' });
  expect(api.services).toHaveBeenCalledWith('business', ['professional'], expect.any(Object));
  fireEvent.click(within(card).getByRole('button', { name: 'Tentar novamente' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(await screen.findByRole('heading', { name: 'Aulas' })).toBeInTheDocument();
  expect(api.professionals).toHaveBeenCalledTimes(1);
  expect(api.gallery).toHaveBeenCalledTimes(1);
});

it('só oferece tentar novamente profissionais quando a consulta deles falha', async () => {
  api.professionals.mockRejectedValueOnce(new Error('indisponível'));
  api.reviews.mockRejectedValueOnce(new Error('indisponível'));
  loadStorefront();

  const first = await screen.findByRole('dialog');
  const firstTitle = first.getAttribute('aria-labelledby');
  const title = document.getElementById(firstTitle).textContent;
  expect(['Depoimentos indisponíveis', 'Profissionais indisponíveis']).toContain(title);
  expect(api.services).not.toHaveBeenCalled();
  fireEvent.click(within(first).getByRole('button', { name: 'Fechar', exact: true }));
  const remaining = title === 'Depoimentos indisponíveis' ? 'Profissionais indisponíveis' : 'Depoimentos indisponíveis';
  const second = await screen.findByRole('dialog', { name: remaining });
  fireEvent.click(within(second).getByRole('button', { name: 'Fechar', exact: true }));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(api.services).not.toHaveBeenCalled();
});

it('mantém as duas ações disponíveis se a tentativa falhar com o card aberto no tema escuro', async () => {
  api.profile.mockResolvedValueOnce({ id: 'business', slug: 'teste', name: 'Vitrine Teste', theme: 'dark' });
  api.gallery.mockRejectedValue(new Error('indisponível'));
  loadStorefront();

  const card = await screen.findByRole('dialog', { name: 'Galeria indisponível' });
  const retry = within(card).getByRole('button', { name: 'Tentar novamente' });
  expect(retry).toHaveClass('bg-gradient-to-r');
  fireEvent.click(retry);
  expect(await within(card).findByRole('button', { name: 'Tentar novamente' })).toBeEnabled();
  expect(within(card).getByRole('button', { name: 'Fechar', exact: true })).toBeEnabled();
  expect(api.gallery).toHaveBeenCalledTimes(2);
});
