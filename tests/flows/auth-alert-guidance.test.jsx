import { signInWithIdentifier } from '../../src/features/accountIdentity/signIn';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import Login from '../../src/pages/auth/Login.jsx';
import PartnerLogin from '../../src/pages/auth/PartnerLogin.jsx';
import { supabase } from '../../src/shared/api/supabase';
import { useFeedback } from '../../src/feedback/useFeedback';
import { fetchUserAccessProfile } from '../../src/shared/lib/auth/profileAccess';
import { ptBR } from '../../src/feedback/messages/ptBR';

vi.mock('../../src/shared/api/supabase', () => ({ supabase: { auth: {
  signInWithPassword: vi.fn(), signOut: vi.fn(), resetPasswordForEmail: vi.fn(),
} } }));
vi.mock('../../src/features/accountIdentity/signIn', () => ({ signInWithIdentifier: vi.fn() }));
vi.mock('../../src/feedback/useFeedback', () => ({ useFeedback: vi.fn() }));
vi.mock('../../src/shared/lib/auth/profileAccess', () => ({ fetchUserAccessProfile: vi.fn() }));

const showMessage = vi.fn();
beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  useFeedback.mockReturnValue({ showMessage });
  supabase.auth.signOut.mockResolvedValue({ error: null });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function openLogin(kind) {
  const partner = kind === 'partner';
  const onLogin = vi.fn();
  const props = { onLogin, beginAuthFlow: () => 1, endAuthFlow: vi.fn() };
  render(<MemoryRouter>{partner ? <PartnerLogin {...props} /> : <Login {...props} />}</MemoryRouter>);
  if (!partner) fireEvent.click(screen.getByRole('button', { name: kind === 'client' ? /Cliente/ : /Profissional/ }));
  fireEvent.change(screen.getByPlaceholderText('E-mail ou username'), { target: { value: 'fixture@example.test' } });
  fireEvent.change(screen.getByPlaceholderText('••••••••'), { target: { value: 'fixture-password' } });
  return onLogin;
}

it.each(['client', 'professional', 'partner'])('offers recovery and signup without disclosing account existence: %s', async kind => {
  signInWithIdentifier.mockResolvedValue({ error: { code: 'invalid_credentials', message: 'Invalid login credentials' } });
  const onLogin = openLogin(kind);
  fireEvent.click(screen.getByRole('button', { name: 'Entrar' }));
  await waitFor(() => expect(showMessage).toHaveBeenCalled());
  const notice = kind === 'partner' ? ptBR.partnerLogin.credentials_invalid : ptBR.login.credentials_invalid;
  expect(notice.body).toContain('Trocar senha');
  expect(notice.body).toContain(kind === 'partner' ? 'Solicitar acesso' : 'Criar conta');
  expect(showMessage).toHaveBeenCalledWith(kind === 'partner' ? 'partnerLogin.credentials_invalid' : 'login.credentials_invalid');
  expect(fetchUserAccessProfile).not.toHaveBeenCalled();
  expect(onLogin).not.toHaveBeenCalled();
});

it.each(['client', 'professional', 'partner'])('uses the shared login rate notice without promising a one-minute recovery: %s', async kind => {
  signInWithIdentifier.mockRejectedValue({ code: 'rate_limit_exceeded', status: 429 });
  openLogin(kind);
  fireEvent.click(screen.getByRole('button', { name: 'Entrar' }));
  await waitFor(() => expect(showMessage).toHaveBeenCalled());
  if (kind === 'partner') {
    expect(showMessage).toHaveBeenCalledExactlyOnceWith('partnerLogin.signin_rate_limit_exceeded');
    expect(ptBR.partnerLogin.signin_rate_limit_exceeded).toMatchObject({ body: ptBR.login.rate_limit_exceeded.body, variant: 'warning' });
  } else expect(showMessage).toHaveBeenCalledWith('login.rate_limit_exceeded');
  expect(ptBR.login.rate_limit_exceeded.body).toContain('alguns minutos');
  expect(ptBR.login.rate_limit_exceeded.body).not.toContain('um minuto');
  expect(fetchUserAccessProfile).not.toHaveBeenCalled();
});

it.each(['client', 'professional', 'partner'])('password reset success remains conditional: %s', async kind => {
  supabase.auth.resetPasswordForEmail.mockResolvedValue({ error: null });
  openLogin(kind);
  fireEvent.click(screen.getByRole('button', { name: 'Trocar senha' }));
  await waitFor(() => expect(showMessage).toHaveBeenCalled());
  if (kind === 'partner') {
    expect(showMessage).toHaveBeenCalledExactlyOnceWith('partnerLogin.reset_sent');
    expect(ptBR.partnerLogin.reset_sent).toMatchObject({ body: ptBR.login.reset_sent.body, variant: 'success', screen: 'light' });
  } else expect(showMessage).toHaveBeenCalledWith('login.reset_sent');
  expect(ptBR.login.reset_sent.body).toMatch(/^Se houver uma conta com esse e-mail/);
});

it('partner reset distinguishes rate limiting from an ordinary failure', async () => {
  supabase.auth.resetPasswordForEmail.mockResolvedValueOnce({ error: { status: 429, message: 'Email rate limit exceeded' } })
    .mockResolvedValueOnce({ error: new Error('Network unavailable') });
  openLogin('partner');
  fireEvent.click(screen.getByRole('button', { name: 'Trocar senha' }));
  await waitFor(() => expect(showMessage).toHaveBeenCalledTimes(1));
  expect(showMessage).toHaveBeenNthCalledWith(1, 'partnerLogin.rate_limit_exceeded');
  await waitFor(() => expect(screen.getByRole('button', { name: 'Trocar senha' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'Trocar senha' }));
  await waitFor(() => expect(showMessage).toHaveBeenCalledTimes(2));
  expect(showMessage).toHaveBeenNthCalledWith(2, 'partnerLogin.reset_error');
});

it.each([
  [{ code: 'captcha_failed', message: 'captcha verification failed: invalid-input-response' }, 'auth_error'],
  [{ code: 'invalid_credentials', message: 'Provider changed its human-readable wording' }, 'credentials_invalid'],
  [{ code: 'email_not_confirmed', message: 'Email not confirmed' }, 'email_not_confirmed'],
])('partner login classifies the actual error rather than any invalid text: %s', async (error, key) => {
  signInWithIdentifier.mockResolvedValue({ error });
  openLogin('partner');
  fireEvent.click(screen.getByRole('button', { name: 'Entrar' }));
  await waitFor(() => expect(showMessage).toHaveBeenCalledTimes(1));
  expect(showMessage).toHaveBeenCalledExactlyOnceWith(`partnerLogin.${key}`);
  expect(fetchUserAccessProfile).not.toHaveBeenCalled();
});

it.each([
  [{ type: 'client' }, 'not_partner'],
  [{ type: 'professional', professionalRole: 'owner' }, 'owner_cannot_request_partner_access'],
])('partner login directs an authenticated account to its proper login: %s', async (profile, key) => {
  signInWithIdentifier.mockResolvedValue({ data: { user: { id: 'fixture' }, session: {} }, error: null });
  fetchUserAccessProfile.mockResolvedValue(profile);
  const onLogin = openLogin('partner');
  fireEvent.click(screen.getByRole('button', { name: 'Entrar' }));
  await waitFor(() => expect(showMessage).toHaveBeenCalledTimes(1));
  expect(showMessage).toHaveBeenCalledExactlyOnceWith(`partnerLogin.${key}`);
  expect(ptBR.partnerLogin[key].body).not.toContain('este negócio');
  expect(supabase.auth.signOut).toHaveBeenCalledOnce();
  expect(onLogin).not.toHaveBeenCalled();
});
