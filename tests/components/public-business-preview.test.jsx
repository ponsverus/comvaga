import { act, render, screen, within } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { hydrateRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import PublicBusinessPreview from '../../src/pages/showcase/components/PublicBusinessPreview.js';
import { publicBusinessSnapshot } from '../../src/pages/showcase/publicBusinessPage.js';

const profile = {
  id: 'business', slug: 'studio', name: 'Studio', theme: 'light', business_group: 'services',
  seo_services: [
    { name: 'Corte', is_active: true },
    { name: 'Barba', is_active: true },
    { name: 'Degrade', is_active: true },
  ],
};

it('shows the existing business-wide service names without inventing price, duration or booking actions', () => {
  render(<PublicBusinessPreview business={publicBusinessSnapshot(profile)} />);
  const section = screen.getByRole('heading', { name: 'Servs' }).closest('section');
  expect(within(section).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['Corte', 'Barba', 'Degrade']);
  expect(within(section).queryByRole('button')).not.toBeInTheDocument();
  expect(within(section).queryByText(/R\$|\bmin\b/)).not.toBeInTheDocument();
});

it.each([['consultations', 'Consultas'], ['classes', 'Aulas']])('uses the current %s section title', (group, title) => {
  render(<PublicBusinessPreview business={publicBusinessSnapshot({ ...profile, business_group: group })} />);
  expect(screen.getByRole('heading', { name: title })).toBeVisible();
});

it('keeps the snapshot limit, removes duplicate names, and ignores inactive services', () => {
  const business = publicBusinessSnapshot({ ...profile, seo_services: [
    { name: 'Corte', is_active: true }, { name: 'Corte', is_active: true },
    { name: 'Inativo', is_active: false }, { name: 'Barba', is_active: true },
    { name: 'Degrade', is_active: true }, { name: 'Quarto', is_active: true },
  ] });
  render(<PublicBusinessPreview business={business} />);
  expect(screen.getAllByRole('listitem')).toHaveLength(3);
  expect(screen.queryByText('Inativo')).not.toBeInTheDocument();
  expect(screen.queryByText('Quarto')).not.toBeInTheDocument();
});

it('does not add an empty service section when the query returns no services', () => {
  render(<PublicBusinessPreview business={publicBusinessSnapshot({ ...profile, seo_services: [] })} />);
  expect(screen.queryByRole('heading', { name: 'Servs' })).not.toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Studio' })).toBeVisible();
});

it('delivers the names in server HTML and preserves them during hydration without new requests', async () => {
  const business = publicBusinessSnapshot({ ...profile, seo_services: [{ name: 'Corte <especial>', is_active: true }] });
  const html = renderToString(<PublicBusinessPreview business={business} />);
  expect(html).toContain('Corte &lt;especial&gt;');
  const host = document.createElement('div');
  host.innerHTML = html;
  document.body.appendChild(host);
  const recover = vi.fn();
  const fetcher = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  let root;
  try {
    await act(async () => { root = hydrateRoot(host, <PublicBusinessPreview business={business} />, { onRecoverableError: recover }); });
    expect(within(host).getByText('Corte <especial>')).toBeVisible();
    expect(recover).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
  } finally {
    if (root) await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
