import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { expect, it } from 'vitest';
import DashboardAnnouncementBar from '../../src/pages/dashboard/components/DashboardAnnouncementBar';
import ShowcaseAnnouncementBar from '../../src/pages/showcase/components/ShowcaseAnnouncementBar.js';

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
