import { act, render, screen, within } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { hydrateRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import PublicBusinessPreview from '../../src/pages/showcase/components/PublicBusinessPreview.js';
import { publicBusinessSnapshot } from '../../src/pages/showcase/publicBusinessPage.js';

const profile = {
  id: 'business', slug: 'studio', name: 'Studio', theme: 'light', business_group: 'services',
  announcement: 'Oferta de corte com Everton', preview_today_dow: 1,
  preview_professionals: [{ id: 'professional', name: 'Ana', status_key: 'OPEN', total_services: 6 }],
  seo_services: [{ name: 'Corte especial', is_active: true }],
};

it('retains the business and professional cards without the recently added service list', () => {
  const business = publicBusinessSnapshot(profile);
  render(<PublicBusinessPreview business={business} />);
  expect(screen.getByRole('heading', { name: 'Studio' })).toBeVisible();
  expect(screen.getByRole('heading', { name: 'Ana' })).toBeVisible();
  expect(screen.getByText('6 servs')).toBeVisible();
  expect(screen.queryByRole('heading', { name: 'Servs' })).not.toBeInTheDocument();
  expect(screen.queryByText('Corte especial')).not.toBeInTheDocument();
  expect(business.seo_services).toEqual(profile.seo_services);
});

it('hydrates the static centered preview without a separator, service list or extra request', async () => {
  const business = publicBusinessSnapshot(profile);
  const html = renderToString(<PublicBusinessPreview business={business} />);
  expect(html).not.toContain('Corte especial');
  const host = document.createElement('div');
  host.innerHTML = html;
  document.body.appendChild(host);
  const recover = vi.fn();
  const fetcher = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  let root;
  try {
    await act(async () => { root = hydrateRoot(host, <PublicBusinessPreview business={business} />, { onRecoverableError: recover }); });
    const bar = host.firstElementChild.firstElementChild;
    expect(bar).toHaveClass('h-10', 'justify-center');
    expect(bar.textContent).toBe(profile.announcement);
    expect(bar.textContent).not.toContain('•');
    expect(within(host).queryByText('Corte especial')).not.toBeInTheDocument();
    expect(recover).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
  } finally {
    if (root) await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
