import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import App from '../../src/App.jsx';
import { supabase } from '../../src/shared/api/supabase';
import { getSupportHref } from '../../src/shared/lib/support/support.js';

vi.mock('../../src/shared/api/supabase', () => ({
  supabase: {
    auth: { getSession: vi.fn(), onAuthStateChange: vi.fn() },
    rpc: vi.fn(),
  },
}));

const session = { user: { id: 'test-user' } };

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  supabase.auth.getSession.mockResolvedValue({ data: { session }, error: null });
  supabase.auth.onAuthStateChange.mockImplementation((onChange) => {
    onChange('INITIAL_SESSION', session);
    return { data: { subscription: { unsubscribe: vi.fn() } } };
  });
  supabase.rpc.mockResolvedValue({ data: null, error: null });
});

afterEach(() => {
  window.history.replaceState(null, '', '/');
  vi.restoreAllMocks();
});

it.each(['/login', '/login/parceiro'])('mostra o perfil indisponível em tela cheia em %s', async (path) => {
  window.history.replaceState(null, '', path);
  render(<App />);

  const dialog = await screen.findByRole('dialog', { name: 'Perfil indisponível' });
  expect(dialog).toHaveAttribute('aria-modal', 'true');
  expect(within(dialog).getByText(/Estamos com dificuldades para confirmar seu perfil/)).toBeVisible();
  expect(within(dialog).getByRole('link', { name: 'Falar com suporte' })).toHaveAttribute('href', getSupportHref());
  expect(supabase.rpc).toHaveBeenCalledWith('get_user_access_profile');

  fireEvent.click(within(dialog).getByRole('button', { name: 'Fechar' }));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(screen.queryByText('Perfil indisponível')).not.toBeInTheDocument();
  expect(screen.getByRole('heading', { level: 1 })).toBeVisible();
});

it('permite tentar confirmar o acesso novamente pelo aviso', async () => {
  window.history.replaceState(null, '', '/login');
  vi.spyOn(console, 'error').mockImplementation(() => {});
  supabase.auth.getSession.mockResolvedValueOnce({ data: null, error: new Error('Falha de rede') });
  render(<App />);

  const dialog = await screen.findByRole('dialog', { name: 'Acesso ainda por validar' });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Tentar confirmar novamente' }));

  expect(await screen.findByRole('dialog', { name: 'Perfil indisponível' })).toBeVisible();
  expect(screen.queryByRole('dialog', { name: 'Acesso ainda por validar' })).not.toBeInTheDocument();
  expect(supabase.rpc).toHaveBeenCalledWith('get_user_access_profile');
});
