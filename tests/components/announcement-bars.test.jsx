import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { expect, it } from 'vitest';
import { act } from 'react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import DashboardAnnouncementBar from '../../src/pages/dashboard/components/DashboardAnnouncementBar';
import DashboardAlertBar from '../../src/pages/dashboard/alerts/DashboardAlertBar';
import ShowcaseAnnouncementBar from '../../src/pages/showcase/components/ShowcaseAnnouncementBar.js';

it('keeps the preview announcement centered without separators until the storefront takes over', async () => {
  const announcement = 'Oferta do dia';
  const serverHtml = renderToString(<ShowcaseAnnouncementBar announcement={announcement} preview />);
  expect(serverHtml.split(announcement)).toHaveLength(2);
  expect(serverHtml).not.toContain('marquee-announcement-motion');
  expect(serverHtml).not.toContain('•');
  expect(serverHtml).toContain('justify-center');

  const host = document.createElement('div');
  host.innerHTML = serverHtml;
  document.body.appendChild(host);
  const initialClass = host.firstElementChild.className;
  const hydrationErrors = [];
  let root;
  try {
    await act(async () => {
      root = hydrateRoot(host, <ShowcaseAnnouncementBar announcement={announcement} preview />, {
        onRecoverableError: (error) => hydrationErrors.push(error),
      });
    });
    expect(hydrationErrors).toEqual([]);
    expect(host.firstElementChild.className).toBe(initialClass);
    expect(host.querySelectorAll('.marquee-announcement-track')).toHaveLength(0);
    expect(host.textContent).toBe(announcement);
    await act(async () => root.render(<ShowcaseAnnouncementBar announcement={announcement} />));
    expect(host.querySelectorAll('.marquee-announcement-track')).toHaveLength(2);
    expect(host.querySelectorAll('.marquee-announcement-track > div')).toHaveLength(40);
    expect(host.querySelector('.sr-only')).toHaveTextContent(announcement);
    expect(host.textContent).toContain('•');
  } finally {
    if (root) await act(async () => root.unmount());
    host.remove();
  }
});

it('deixa uma cópia de cada atalho do Dashboard na ordem de Tab', () => {
  const supportHref = 'https://wa.me/5500000000000';
  const { container } = render(
    <MemoryRouter>
      <DashboardAnnouncementBar businessSlug="exemplo" supportHref={supportHref} />
    </MemoryRouter>,
  );

  expect(screen.getByRole('link', { name: 'Ver vitrine' })).toHaveAttribute('href', '/v/exemplo');
  expect(screen.getByRole('link', { name: 'Suporte' })).toHaveAttribute('href', supportHref);
  const links = [...container.querySelectorAll('a')];
  expect(links.length).toBeGreaterThan(2);
  expect(links.filter((link) => link.tabIndex === 0)).toEqual(links.slice(0, 2));
});

it.each([['  Bem-vindos  ', 'Bem-vindos'], ['   ', 'Comvaga']])(
  'preserva o anúncio público %s na faixa distribuída',
  (announcement, expected) => {
    const { container } = render(<ShowcaseAnnouncementBar announcement={announcement} />);
    expect(container.querySelector('.sr-only')).toHaveTextContent(expected);
    const tracks = container.querySelectorAll('.marquee-announcement-track');
    expect(tracks).toHaveLength(2);
    for (const track of tracks) {
      expect(track).toHaveAttribute('aria-hidden', 'true');
      expect(track.firstElementChild).toHaveTextContent(expected);
    }
  },
);

it.each([
  ['billing-status', 'Cancelado. Data de término indisponível.'],
  ['billing-sync', 'Pagamento em ajuste. Aguarde para mudar o plano.'],
  ['billing-load-error', 'Houve um erro ao verificar o pagamento agora.'],
  ['clock', 'Horário indisponível. Dados de hoje incompletos.'],
])('exibe o aviso superior %s em caixa alta apenas no componente', (id, text) => {
  render(<DashboardAlertBar alerts={[{ id, text, tone: 'warning' }]} />);
  expect(screen.getByText(text)).toHaveClass('uppercase');
  expect(screen.getByText(text)).toHaveTextContent(text);
});
