import { afterEach, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import App from '../../src/App.jsx';
import { useAppSession } from '../../src/app/useAppSession';
import HomePublicPreview from '../../src/pages/home/components/HomePublicPreview.jsx';
import { getCustomPlanHref, getSupportHref } from '../../src/shared/lib/support/support.js';
import { SupportHrefContext } from '../../src/shared/lib/support/supportContext.js';

vi.mock('../../src/app/useAppSession', () => ({ useAppSession: vi.fn() }));
vi.mock('../../src/shared/api/supabase', () => ({ supabase: {} }));

afterEach(() => window.history.replaceState(null, '', '/'));

it.each([
  ['cliente', { id: 'client-id' }, 'client', 'client'],
  ['profissional', { id: 'professional-id' }, 'professional', 'professional'],
  ['visitante', null, null, 'public'],
  ['acesso encerrado', null, 'professional', 'public'],
])('usa a mensagem de %s no ícone flutuante e no rodapé de Sobre', (_case, user, userType, expectedType) => {
  window.history.replaceState(null, '', '/sobre');
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  useAppSession.mockReturnValue({ user, userType, booting: false, setRecoveryMode: vi.fn() });

  render(<App />);

  const expectedHref = getSupportHref(expectedType);
  expect(screen.getByRole('link', { name: 'Suporte' })).toHaveAttribute('href', expectedHref);
  expect(screen.getByRole('link', { name: 'Fale conosco pelo WhatsApp' })).toHaveAttribute('href', expectedHref);
});

it('usa a mensagem de acesso no rodapé e a mensagem fixa no plano personalizado', () => {
  const home = (
    <MemoryRouter>
      <HomePublicPreview />
    </MemoryRouter>
  );
  const { rerender } = render(home);
  const footer = () => screen.getByRole('link', { name: 'Suporte', exact: true });
  const customPlan = () => screen.getByRole('link', { name: 'Falar com suporte', exact: true });

  expect(footer()).toHaveAttribute('href', getSupportHref());
  expect(customPlan()).toHaveAttribute('href', getCustomPlanHref());

  rerender(<SupportHrefContext.Provider value={getSupportHref('client')}>{home}</SupportHrefContext.Provider>);

  expect(footer()).toHaveAttribute('href', getSupportHref('client'));
  expect(customPlan()).toHaveAttribute('href', getCustomPlanHref());
});
