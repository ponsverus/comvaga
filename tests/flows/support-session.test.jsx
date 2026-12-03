import { afterEach, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import App from '../../src/App.jsx';
import { useAppSession } from '../../src/app/useAppSession';
import HomePublicPreview from '../../src/components/HomePublicPreview.jsx';
import { getCustomPlanHref, getSupportHref } from '../../src/support.js';
import { SupportHrefContext } from '../../src/supportContext.js';

vi.mock('../../src/app/useAppSession', () => ({ useAppSession: vi.fn() }));
vi.mock('../../src/supabase', () => ({ supabase: {} }));

afterEach(() => window.history.replaceState(null, '', '/'));

it.each([
  ['cliente', { id: 'client-id' }, 'client', 'client'],
  ['profissional', { id: 'professional-id' }, 'professional', 'professional'],
  ['visitante', null, null, 'public'],
  ['sessão encerrada', null, 'professional', 'public'],
])('usa a mensagem de %s no botão flutuante e no rodapé de Sobre', (_case, user, userType, expectedType) => {
  window.history.replaceState(null, '', '/sobre');
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  useAppSession.mockReturnValue({ user, userType, booting: false, setRecoveryMode: vi.fn() });

  render(<App />);

  const expectedHref = getSupportHref(expectedType);
  expect(screen.getByRole('link', { name: 'SUPORTE' })).toHaveAttribute('href', expectedHref);
  expect(screen.getByRole('link', { name: 'Fale conosco pelo WhatsApp' })).toHaveAttribute('href', expectedHref);
});

it('usa a mensagem da sessão no rodapé e a mensagem fixa no plano personalizado', () => {
  const home = (
    <MemoryRouter>
      <HomePublicPreview />
    </MemoryRouter>
  );
  const { rerender } = render(home);
  const footer = () => screen.getByRole('link', { name: 'SUPORTE', exact: true });
  const customPlan = () => screen.getByRole('link', { name: 'Falar com suporte', exact: true });

  expect(footer()).toHaveAttribute('href', getSupportHref());
  expect(customPlan()).toHaveAttribute('href', getCustomPlanHref());

  rerender(<SupportHrefContext.Provider value={getSupportHref('client')}>{home}</SupportHrefContext.Provider>);

  expect(footer()).toHaveAttribute('href', getSupportHref('client'));
  expect(customPlan()).toHaveAttribute('href', getCustomPlanHref());
});
