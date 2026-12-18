import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes } from 'react-router';
import { beforeEach, expect, it, vi } from 'vitest';
import Showcase from '../../src/pages/showcase/Showcase';
import FeedbackProvider from '../../src/feedback/FeedbackProvider';
import { ptBR } from '../../src/feedback/messages/ptBR.js';

const api = vi.hoisted(() => ({
  profile: vi.fn(),
  gallery: vi.fn(),
  reviews: vi.fn(),
  professionals: vi.fn(),
  services: vi.fn(),
  servicesPage: vi.fn(),
  metadata: vi.fn(),
  publishReview: vi.fn(),
}));
vi.mock('../../src/shared/api/supabase', () => ({ supabase: {} }));
vi.mock('../../src/entities/client/clientsApi', () => ({ fetchCurrentClientId: async () => 'client-profile' }));
vi.mock('../../src/pages/showcase/api/showcaseApi', () => ({
  getPublicUrl: (_bucket, path) => path ? `https://comvaga.test/${path}` : '',
  fetchOfficialDate: async () => ({ date: '2026-12-10' }),
  fetchShowcaseBusinessBySlug: api.profile,
  fetchShowcaseProfessionals: api.professionals,
  fetchShowcaseServicesFirstPages: api.services,
  fetchShowcaseGallery: api.gallery,
  fetchShowcaseReviews: api.reviews,
  fetchBusinessBookingAvailability: async () => ({ booking_allowed: true }),
  fetchShowcaseServicesPage: api.servicesPage,
  fetchShowcaseServiceById: vi.fn(),
  createBusinessReview: api.publishReview,
  fetchBusinessFavorite: async () => false,
}));

vi.mock('../../src/shared/lib/seo/seoMetadata.js', async (importOriginal) => {
  const real = await importOriginal();
  return {
    ...real,
    buildBusinessMetadata: (business, services, image) => {
      api.metadata(business.id, services);
      return real.buildBusinessMetadata(business, services, image);
    },
  };
});

function loadStorefront({ user, userType, initialBusiness } = {}) {
  render(
    <MemoryRouter initialEntries={['/v/teste']}>
      <FeedbackProvider>
        <Link to="/v/teste">Abrir primeira Vitrine</Link>
        <Link to="/v/outra">Abrir outra Vitrine</Link>
        <Routes><Route path="/v/:slug" element={<Showcase user={user} userType={userType} initialBusiness={initialBusiness} />} /></Routes>
      </FeedbackProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  api.profile.mockResolvedValue({
    id: 'business', slug: 'teste', name: 'Vitrine Teste', theme: 'light',
    business_type: 'Ensino', business_group: 'classes',
  });
  api.professionals.mockResolvedValue([{ id: 'professional', name: 'Ana' }]);
  api.services.mockResolvedValue([]);
  api.gallery.mockResolvedValue([]);
  api.reviews.mockResolvedValue([]);
  api.publishReview.mockResolvedValue(undefined);
});

it('usa o perfil inicial da URL e carrega as áreas da Vitrine enquanto atualiza o perfil em segundo plano', async () => {
  const profileRefresh = Promise.withResolvers();
  const initialBusiness = {
    id: 'business', slug: 'teste', name: 'Vitrine Inicial', theme: 'light',
    business_type: 'Ensino', business_group: 'classes',
  };
  api.profile.mockReturnValueOnce(profileRefresh.promise);
  api.gallery.mockResolvedValueOnce([{ id: 'photo', path: 'foto.webp' }]);
  loadStorefront({ initialBusiness });

  expect(await screen.findByRole('button', { name: 'Ampliar imagem 1 da galeria' })).toBeVisible();
  expect(api.gallery).toHaveBeenCalledWith('business', expect.any(Object));
  expect(document.querySelector('link[rel="canonical"]')).toHaveAttribute('href', 'https://comvaga.com.br/v/teste');

  await act(async () => profileRefresh.resolve({ ...initialBusiness, name: 'Vitrine Atualizada' }));
  expect(await screen.findByRole('heading', { name: 'Vitrine Atualizada' })).toBeVisible();
  expect(api.gallery).toHaveBeenCalledOnce();
});

it('descarta uma falha da carga inicial depois de trocar de Vitrine', async () => {
  const firstGallery = Promise.withResolvers();
  api.gallery.mockReturnValueOnce(firstGallery.promise);
  api.profile.mockImplementation(async (slug) => ({
    id: slug, slug, name: slug === 'teste' ? 'Vitrine Teste' : 'Vitrine Outra', theme: 'light',
    business_type: 'Ensino', business_group: 'classes',
  }));
  loadStorefront();
  await screen.findByRole('heading', { name: 'Vitrine Teste' });
  expect(api.gallery).toHaveBeenCalledWith('teste', expect.any(Object));

  fireEvent.click(screen.getByRole('link', { name: 'Abrir outra Vitrine' }));
  await screen.findByRole('heading', { name: 'Vitrine Outra' });
  expect(api.gallery).toHaveBeenCalledWith('outra', expect.any(Object));

  await act(async () => firstGallery.reject(new Error('Resposta fora de contexto')));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(document.querySelector('link[rel="canonical"]')).toHaveAttribute('href', 'https://comvaga.com.br/v/outra');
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
  expect(screen.getByRole('dialog', { name: 'Galeria atualizada' })).toBeVisible();
  expect(api.profile).toHaveBeenCalledTimes(1);
  expect(api.services).toHaveBeenCalledTimes(1);
});

it('abre outro aviso se a nova tentativa da galeria falhar após fechar o card', async () => {
  let rejectGallery;
  api.gallery.mockRejectedValueOnce(new Error('indisponível')).mockImplementationOnce(
    () => new Promise((_resolve, reject) => { rejectGallery = reject; }),
  );
  loadStorefront();
  const card = await screen.findByRole('dialog', { name: 'Galeria indisponível' });
  fireEvent.click(within(card).getByRole('button', { name: 'Tentar novamente' }));
  fireEvent.click(within(card).getByRole('button', { name: 'Fechar', exact: true }));
  await act(async () => rejectGallery(new Error('indisponível')));
  const result = await screen.findByRole('dialog', { name: 'Galeria indisponível' });
  expect(within(result).getByText(ptBR.alerts.section_refresh_failed.body)).toBeVisible();
  expect(within(result).queryByRole('button', { name: 'Anterior' })).not.toBeInTheDocument();
  expect(within(result).getByRole('button', { name: 'Tentar novamente' })).toBeEnabled();
  expect(api.gallery).toHaveBeenCalledTimes(2);
});

it('busca galeria e depoimentos antes dos profissionais e só consulta o catálogo após receber os IDs', async () => {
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
  fireEvent.click(await within(card).findByRole('button', { name: 'Próxima' }));
  expect(screen.getByRole('dialog', { name: 'Aulas atualizadas' })).toBeVisible();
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

it('mantém Fechar e Tentar novamente disponíveis se a tentativa falhar com o card aberto no tema escuro', async () => {
  api.profile.mockResolvedValueOnce({ id: 'business', slug: 'teste', name: 'Vitrine Teste', theme: 'dark' });
  api.gallery.mockRejectedValue(new Error('indisponível'));
  loadStorefront();

  const card = await screen.findByRole('dialog', { name: 'Galeria indisponível' });
  const retry = within(card).getByRole('button', { name: 'Tentar novamente' });
  expect(retry).toHaveClass('bg-gradient-to-r');
  fireEvent.click(retry);
  const next = await within(card).findByRole('button', { name: 'Próxima' });
  expect(within(card).getByText('Houve um erro ao carregar as fotos da galeria. Tente novamente.')).toBeVisible();
  expect(within(card).getByRole('button', { name: 'Fechar', exact: true })).toBeEnabled();
  expect(within(card).queryByRole('button', { name: 'Tentar novamente' })).not.toBeInTheDocument();
  fireEvent.click(next);
  expect(within(card).getByText(ptBR.alerts.section_refresh_failed.body)).toBeVisible();
  expect(within(card).getByRole('button', { name: 'Anterior' })).toBeEnabled();
  expect(within(card).getByRole('button', { name: 'Tentar novamente' })).toBeEnabled();
  expect(within(card).getByRole('button', { name: 'Fechar', exact: true })).toBeEnabled();
  expect(api.gallery).toHaveBeenCalledTimes(2);
});

async function authorizeReviewPublication(rating = 5) {
  fireEvent.click(await screen.findByRole('button', { name: `${rating} estrelas` }));
  fireEvent.click(screen.getByRole('button', { name: /^Enviar para/ }));
  const consent = await screen.findByRole('dialog', { name: 'Publicar depoimento?' });
  fireEvent.click(within(consent).getByRole('button', { name: 'Autorizar e publicar' }));
}

async function publishReview() {
  loadStorefront({ user: { id: 'client' }, userType: 'client' });
  await authorizeReviewPublication();
}

const publishedReview = {
  id: 'review', rating: 5, comment: 'Depoimento publicado', created_at: '2026-12-10T12:00:00Z',
};

it('confirma o envio antes de atualizar a lista e mantém só o sucesso quando a consulta funciona', async () => {
  let finishRead;
  api.reviews.mockResolvedValueOnce([]).mockImplementationOnce(
    () => new Promise((resolve) => { finishRead = resolve; }),
  );
  await publishReview();
  const success = await screen.findByRole('dialog', { name: 'Depoimento registrado' });
  expect(within(success).queryByRole('button', { name: 'Próxima' })).not.toBeInTheDocument();
  expect(api.publishReview).toHaveBeenCalledOnce();

  await act(async () => finishRead([publishedReview]));
  fireEvent.click(within(success).getByRole('button', { name: 'OK' }));
  expect(await screen.findByText('Depoimento publicado')).toBeVisible();
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

it('divide o aviso de recarga em páginas e repete apenas a leitura', async () => {
  let completeRetry;
  api.reviews.mockResolvedValueOnce([])
    .mockRejectedValueOnce(new Error('consulta indisponível'))
    .mockImplementationOnce(() => new Promise((resolve) => { completeRetry = resolve; }));

  await publishReview();
  const success = await screen.findByRole('dialog', { name: 'Depoimento registrado' });
  fireEvent.click(await within(success).findByRole('button', { name: 'Próxima' }));

  const warning = await screen.findByRole('dialog', { name: 'Depoimentos desatualizados' });
  expect(within(warning).getByRole('button', { name: 'Anterior' })).toBeEnabled();
  expect(within(warning).getByText(/Seu depoimento foi publicado/)).toBeVisible();
  const retry = within(warning).getByRole('button', { name: 'Tentar novamente' });
  expect(retry).toHaveClass('bg-vprimary');
  fireEvent.click(retry);
  expect(within(warning).getByRole('button', { name: 'Carregando...' })).toBeDisabled();
  expect(within(warning).getByRole('button', { name: 'Fechar', exact: true })).toBeEnabled();

  await act(async () => completeRetry([publishedReview]));
  expect(await screen.findByText('Depoimento publicado')).toBeVisible();
  fireEvent.click(await within(warning).findByRole('button', { name: 'Próxima' }));
  expect(screen.getByRole('dialog', { name: 'Depoimentos atualizados' })).toBeVisible();
  expect(api.publishReview).toHaveBeenCalledOnce();
  expect(api.reviews).toHaveBeenCalledTimes(3);
  expect(api.profile).toHaveBeenCalledTimes(3);
});

it.each(['sucesso', 'falha'])('descarta em silêncio a tentativa anterior de atualizar depoimentos (%s)', async (outcome) => {
  const olderRetry = Promise.withResolvers();
  const newerRefresh = Promise.withResolvers();
  const original = { ...publishedReview, comment: 'Depoimento que já estava na tela' };
  api.reviews.mockResolvedValueOnce([original])
    .mockRejectedValueOnce(new Error('Falha da primeira recarga'))
    .mockReturnValueOnce(olderRetry.promise)
    .mockReturnValueOnce(newerRefresh.promise);

  await publishReview();
  const firstSuccess = await screen.findByRole('dialog', { name: 'Depoimento registrado' });
  fireEvent.click(await within(firstSuccess).findByRole('button', { name: 'Próxima' }));
  const warning = await screen.findByRole('dialog', { name: 'Depoimentos desatualizados' });
  fireEvent.click(within(warning).getByRole('button', { name: 'Tentar novamente' }));
  fireEvent.click(within(warning).getByRole('button', { name: 'Fechar', exact: true }));

  await authorizeReviewPublication(4);
  const secondSuccess = await screen.findByRole('dialog', { name: 'Depoimento registrado' });
  fireEvent.click(within(secondSuccess).getByRole('button', { name: 'OK' }));
  expect(api.reviews).toHaveBeenCalledTimes(4);

  await act(async () => {
    if (outcome === 'sucesso') olderRetry.resolve([publishedReview]);
    else olderRetry.reject(new Error('Falha da tentativa antiga'));
  });
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(screen.getByText(original.comment)).toBeVisible();
  expect(screen.queryByText(publishedReview.comment)).not.toBeInTheDocument();

  await act(async () => newerRefresh.reject(new Error('Falha da recarga mais recente')));
  expect(await screen.findByRole('dialog', { name: 'Depoimentos desatualizados' })).toBeVisible();
  expect(api.publishReview).toHaveBeenCalledTimes(2);
});

it('preserva as notas atualizadas quando o perfil inicial termina depois do depoimento', async () => {
  const backgroundProfile = Promise.withResolvers();
  const initialBusiness = {
    id: 'business', slug: 'teste', name: 'Vitrine Inicial', theme: 'light',
    business_type: 'Ensino', business_group: 'classes', preview_rating: 3,
    professional_ratings: [{ id: 'professional', rating: 2.5, count: 1 }],
  };
  api.profile.mockReturnValueOnce(backgroundProfile.promise)
    .mockResolvedValueOnce({
      ...initialBusiness, preview_rating: 4,
      professional_ratings: [{ id: 'professional', rating: 4.5, count: 2 }],
    });
  api.reviews.mockResolvedValueOnce([]).mockResolvedValueOnce([publishedReview]);
  loadStorefront({ initialBusiness, user: { id: 'client' }, userType: 'client' });
  await authorizeReviewPublication();

  expect(await screen.findByText(publishedReview.comment)).toBeVisible();
  expect(screen.getByText('4.0')).toBeVisible();
  expect(screen.getByText('4.5')).toBeVisible();

  await act(async () => backgroundProfile.resolve({ ...initialBusiness, name: 'Vitrine com perfil atualizado' }));
  expect(screen.getByRole('heading', { name: 'Vitrine com perfil atualizado' })).toBeVisible();
  expect(screen.getByText('4.0')).toBeVisible();
  expect(screen.getByText('4.5')).toBeVisible();
  expect(screen.getByText(publishedReview.comment)).toBeVisible();
  expect(screen.queryByText('3.0')).not.toBeInTheDocument();
  expect(screen.queryByText('2.5')).not.toBeInTheDocument();
});

it('mantém a recarga pendente quando a consulta retorna sem o perfil da Vitrine', async () => {
  const profile = {
    id: 'business', slug: 'teste', name: 'Vitrine Teste', theme: 'light',
    business_type: 'Ensino', business_group: 'classes',
  };
  api.profile.mockResolvedValueOnce(profile).mockResolvedValueOnce(null).mockResolvedValueOnce(profile);
  api.reviews.mockResolvedValueOnce([]).mockResolvedValue([publishedReview]);

  await publishReview();
  const success = await screen.findByRole('dialog', { name: 'Depoimento registrado' });
  fireEvent.click(await within(success).findByRole('button', { name: 'Próxima' }));
  const warning = await screen.findByRole('dialog', { name: 'Depoimentos desatualizados' });
  expect(screen.queryByText(publishedReview.comment)).not.toBeInTheDocument();

  fireEvent.click(within(warning).getByRole('button', { name: 'Tentar novamente' }));
  expect(await screen.findByText(publishedReview.comment)).toBeVisible();
  fireEvent.click(await within(warning).findByRole('button', { name: 'Próxima' }));
  expect(await screen.findByRole('dialog', { name: 'Depoimentos atualizados' })).toBeVisible();
  expect(api.publishReview).toHaveBeenCalledOnce();
});

it('abre um card separado se a leitura falhar depois de fechar o sucesso', async () => {
  let failRead;
  api.reviews.mockResolvedValueOnce([]).mockImplementationOnce(
    () => new Promise((_resolve, reject) => { failRead = reject; }),
  );

  await publishReview();
  const success = await screen.findByRole('dialog', { name: 'Depoimento registrado' });
  fireEvent.click(within(success).getByRole('button', { name: 'OK' }));
  await act(async () => failRead(new Error('consulta indisponível')));

  const warning = await screen.findByRole('dialog', { name: 'Depoimentos desatualizados' });
  expect(within(warning).queryByRole('button', { name: 'Anterior' })).not.toBeInTheDocument();
  expect(within(warning).getByRole('button', { name: 'Tentar novamente' })).toBeEnabled();
  expect(api.publishReview).toHaveBeenCalledOnce();
});

it('mostra o aviso de erro no envio quando salvar o depoimento falha', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  api.publishReview.mockRejectedValueOnce(new Error('envio recusado'));
  await publishReview();

  expect(await screen.findByRole('dialog', { name: 'Erro ao enviar depoimento' })).toBeVisible();
  expect(api.reviews).toHaveBeenCalledOnce();
});

const reviewRows = (prefix, count) => Array.from({ length: count }, (_, index) => ({
  id: `${prefix}-${index + 1}`,
  comment: `${prefix} ${index + 1}`,
  rating: 5,
}));

it('oferece Fechar e Tentar novamente se a busca por mais depoimentos falhar e carrega o lote sem aviso se a nova tentativa der certo', async () => {
  let finishRetry;
  api.reviews.mockResolvedValueOnce(reviewRows('Primeira página', 13))
    .mockRejectedValueOnce(new Error('consulta indisponível'))
    .mockImplementationOnce(() => new Promise((resolve) => { finishRetry = resolve; }));
  loadStorefront();
  fireEvent.click(await screen.findByRole('button', { name: 'Página 2' }));

  const warning = await screen.findByRole('dialog', { name: 'Erro ao carregar depoimentos' });
  const retry = within(warning).getByRole('button', { name: 'Tentar novamente' });
  fireEvent.click(retry);
  const busy = within(warning).getByRole('button', { name: 'Carregando...' });
  expect(busy).toBeDisabled();
  expect(within(warning).getByRole('button', { name: 'Fechar', exact: true })).toBeEnabled();
  fireEvent.click(busy);
  expect(api.reviews).toHaveBeenCalledTimes(3);
  expect(api.reviews.mock.calls[1][1].cursor).toEqual(api.reviews.mock.calls[2][1].cursor);

  await act(async () => finishRetry(reviewRows('Segunda página', 1)));
  expect(await screen.findByText('Segunda página 1')).toBeVisible();
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

it.each([true, false])('ao trocar de Vitrine cancela a busca pela próxima página de depoimentos e descarta o resultado anterior (%s)', async (requestSucceeds) => {
  let finishOldPage;
  let oldSignal;
  api.profile.mockImplementation(async (slug) => ({ id: slug, slug, name: slug, theme: 'light' }));
  api.reviews.mockImplementation(async (businessId, { cursor, signal }) => {
    if (businessId === 'teste' && cursor) {
      oldSignal = signal;
      return new Promise((resolve, reject) => {
        finishOldPage = () => requestSucceeds ? resolve(reviewRows('Página antiga', 13)) : reject(new Error('resposta antiga'));
      });
    }
    return reviewRows(businessId, businessId === 'teste' ? 13 : 12);
  });
  loadStorefront();
  fireEvent.click(await screen.findByRole('button', { name: 'Página 2' }));
  expect(oldSignal.aborted).toBe(false);
  fireEvent.click(screen.getByRole('link', { name: 'Abrir outra Vitrine' }));
  expect(await screen.findByText('outra 1')).toBeVisible();
  expect(oldSignal.aborted).toBe(true);

  await act(async () => finishOldPage());
  expect(screen.queryByRole('button', { name: 'Página 2' })).not.toBeInTheDocument();
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

it('ignora a próxima página de depoimentos da primeira visita ao voltar para a mesma Vitrine', async () => {
  let finishOldPage;
  let visits = 0;
  api.profile.mockImplementation(async (slug) => ({ id: slug, slug, name: slug }));
  api.reviews.mockImplementation(async (businessId, { cursor }) => {
    if (businessId === 'outra') return reviewRows('Outra Vitrine', 1);
    if (!cursor) return reviewRows(`Visita ${++visits}`, 13);
    if (visits === 1) return new Promise((resolve) => { finishOldPage = resolve; });
    return reviewRows('Nova segunda página', 1);
  });
  loadStorefront();
  fireEvent.click(await screen.findByRole('button', { name: 'Página 2' }));
  fireEvent.click(screen.getByRole('link', { name: 'Abrir outra Vitrine' }));
  expect(await screen.findByText('Outra Vitrine 1')).toBeVisible();
  fireEvent.click(screen.getByRole('link', { name: 'Abrir primeira Vitrine' }));
  expect(await screen.findByText('Visita 2 1')).toBeVisible();

  await act(async () => finishOldPage(reviewRows('Página antiga', 1)));
  expect(screen.getByText('Visita 2 1')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Página 2' }));
  expect(await screen.findByText('Nova segunda página 1')).toBeVisible();
  expect(screen.queryByText('Página antiga 1')).not.toBeInTheDocument();
});

const galleryRows = (prefix, count) => Array.from({ length: count }, (_, index) => ({
  id: `${prefix}-${index + 1}`,
  path: `${prefix}-${index + 1}.webp`,
  sort_order: index,
}));

function observeGallery() {
  const callbacks = [];
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback) { callbacks.push(callback); }
    observe() {}
    disconnect() {}
  });
  return callbacks;
}

it('pausa a busca automática por mais fotos e repete somente o lote que falhou', async () => {
  const callbacks = observeGallery();
  const failedRetry = Promise.withResolvers();
  const successfulRetry = Promise.withResolvers();
  api.gallery.mockResolvedValueOnce(galleryRows('inicio', 13))
    .mockRejectedValueOnce(new Error('consulta indisponível'))
    .mockReturnValueOnce(failedRetry.promise)
    .mockReturnValueOnce(successfulRetry.promise)
    .mockResolvedValueOnce(galleryRows('fim', 1));
  loadStorefront();
  await screen.findByRole('button', { name: 'Ampliar imagem 12 da galeria' });
  await waitFor(() => expect(callbacks).toHaveLength(1));

  act(() => callbacks[0]([{ isIntersecting: true }]));
  const warning = await screen.findByRole('dialog', { name: 'Erro ao carregar mais fotos' });
  expect(callbacks).toHaveLength(1);
  expect(screen.getByRole('button', { name: 'Ampliar imagem 12 da galeria' })).toBeVisible();
  fireEvent.click(within(warning).getByRole('button', { name: 'Tentar novamente' }));
  expect(within(warning).getByRole('button', { name: 'Carregando...' })).toBeDisabled();
  expect(within(warning).getByRole('button', { name: 'Fechar', exact: true })).toBeEnabled();
  expect(api.gallery.mock.calls[2][1].cursor).toEqual(api.gallery.mock.calls[1][1].cursor);

  await act(async () => failedRetry.reject(new Error('consulta ainda indisponível')));
  expect(within(warning).getByRole('button', { name: 'Tentar novamente' })).toBeEnabled();
  expect(within(warning).queryByRole('button', { name: 'Próxima' })).not.toBeInTheDocument();
  expect(within(warning).getByText('Houve um erro ao carregar mais fotos da galeria. Tente novamente.')).toBeVisible();

  fireEvent.click(within(warning).getByRole('button', { name: 'Tentar novamente' }));
  expect(api.gallery.mock.calls[3][1].cursor).toEqual(api.gallery.mock.calls[1][1].cursor);
  await act(async () => successfulRetry.resolve(galleryRows('mais-fotos', 13)));
  expect(await screen.findByRole('button', { name: 'Ampliar imagem 24 da galeria' })).toBeVisible();
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(api.gallery).toHaveBeenCalledTimes(4);
  await waitFor(() => expect(callbacks).toHaveLength(2));
  act(() => callbacks[1]([{ isIntersecting: true }]));
  expect(await screen.findByRole('button', { name: 'Ampliar imagem 25 da galeria' })).toBeVisible();
  expect(api.gallery).toHaveBeenCalledTimes(5);
});

it('fechar o aviso da galeria mantém a pausa e as fotos que já chegaram', async () => {
  const callbacks = observeGallery();
  api.gallery.mockResolvedValueOnce(galleryRows('inicio', 13))
    .mockRejectedValueOnce(new Error('consulta indisponível'));
  loadStorefront();
  await screen.findByRole('button', { name: 'Ampliar imagem 12 da galeria' });
  await waitFor(() => expect(callbacks).toHaveLength(1));

  act(() => callbacks[0]([{ isIntersecting: true }]));
  const warning = await screen.findByRole('dialog', { name: 'Erro ao carregar mais fotos' });
  fireEvent.click(within(warning).getByRole('button', { name: 'Fechar', exact: true }));
  act(() => callbacks[0]([{ isIntersecting: true }]));

  expect(callbacks).toHaveLength(1);
  expect(api.gallery).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Ampliar imagem 12 da galeria' })).toBeVisible();
});

it.each([true, false])('ao trocar de Vitrine descarta as fotos ou o erro do lote anterior (%s)', async (requestSucceeds) => {
  const callbacks = observeGallery();
  let finishOldPage;
  let oldSignal;
  api.profile.mockImplementation(async (slug) => ({ id: slug, slug, name: slug }));
  api.gallery.mockImplementation(async (businessId, { cursor, signal }) => {
    if (businessId === 'teste' && cursor) {
      oldSignal = signal;
      return new Promise((resolve, reject) => {
        finishOldPage = () => requestSucceeds ? resolve(galleryRows('fotos-antigas', 1)) : reject(new Error('consulta antiga'));
      });
    }
    return galleryRows(businessId, businessId === 'teste' ? 13 : 1);
  });
  loadStorefront();
  await waitFor(() => expect(callbacks).toHaveLength(1));
  act(() => callbacks[0]([{ isIntersecting: true }]));

  fireEvent.click(screen.getByRole('link', { name: 'Abrir outra Vitrine' }));
  const newPhoto = await screen.findByRole('button', { name: 'Ampliar imagem 1 da galeria' });
  expect(newPhoto.querySelector('img')).toHaveAttribute('src', 'https://comvaga.test/outra-1.webp');
  expect(oldSignal.aborted).toBe(true);

  await act(async () => finishOldPage());
  expect(screen.queryByRole('button', { name: 'Ampliar imagem 2 da galeria' })).not.toBeInTheDocument();
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

const serviceRows = (businessId, count, totalCount, start = 0) => Array.from({ length: count }, (_, index) => ({
  id: `${businessId}-${start + index}`,
  professional_id: `${businessId}-professional`,
  name: `${businessId} serv ${start + index}`,
  total_count: totalCount,
  duration_minutes: 30,
  price: 35,
  effective_price: 35,
  is_active: true,
}));

function mockServiceStorefronts() {
  api.profile.mockImplementation(async (slug) => ({ id: slug, slug, name: slug, theme: 'light' }));
  api.professionals.mockImplementation(async (id) => [{ id: `${id}-professional`, name: id }]);
  api.services.mockImplementation(async (id) => serviceRows(id, id === 'teste' ? 6 : 1, id === 'teste' ? 13 : 1));
}

it.each([true, false])('ao trocar de Vitrine interrompe a busca por mais servs e descarta o retorno anterior (%s)', async (requestSucceeds) => {
  let finishOldPage;
  let oldSignal;
  mockServiceStorefronts();
  api.servicesPage.mockImplementationOnce((_id, { signal }) => {
    oldSignal = signal;
    return new Promise((resolve, reject) => {
      finishOldPage = () => requestSucceeds
        ? resolve({ rows: serviceRows('teste', 6, 13, 6), totalCount: 13 })
        : reject(new Error('consulta da Vitrine anterior'));
    });
  });
  loadStorefront();
  fireEvent.click(await screen.findByRole('button', { name: 'Página 3' }));
  expect(oldSignal.aborted).toBe(false);

  fireEvent.click(screen.getByRole('link', { name: 'Abrir outra Vitrine' }));
  expect(await screen.findByRole('button', { name: 'Agendar outra serv 0' })).toBeVisible();
  expect(oldSignal.aborted).toBe(true);

  await act(async () => finishOldPage());
  expect(api.servicesPage).toHaveBeenCalledTimes(1);
  const callsForCurrentBusiness = api.metadata.mock.calls.filter(([id]) => id === 'outra');
  expect(callsForCurrentBusiness.length).toBeGreaterThan(0);
  expect(callsForCurrentBusiness.at(-1)[1].map(({ id }) => id)).toEqual(['outra-0']);
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

it('usa o mesmo sinal para carregar em ordem as páginas de servs da Vitrine atual', async () => {
  mockServiceStorefronts();
  api.servicesPage.mockResolvedValueOnce({ rows: serviceRows('teste', 6, 13, 6), totalCount: 13 })
    .mockResolvedValueOnce({ rows: serviceRows('teste', 1, 13, 12), totalCount: 13 });
  loadStorefront();
  fireEvent.click(await screen.findByRole('button', { name: 'Página 3' }));

  expect(await screen.findByRole('button', { name: 'Agendar teste serv 12' })).toBeVisible();
  const [[firstId, firstPage], [secondId, secondPage]] = api.servicesPage.mock.calls;
  expect(firstId).toBe('teste-professional');
  expect(secondId).toBe(firstId);
  expect(firstPage.cursor.id).toBe('teste-5');
  expect(secondPage.cursor.id).toBe('teste-11');
  expect(secondPage.signal).toBe(firstPage.signal);
  expect(secondPage.signal.aborted).toBe(false);
});
