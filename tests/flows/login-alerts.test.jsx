import { beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Login from '../../src/pages/Login.jsx';
import { useFeedback } from '../../src/feedback/useFeedback';
import { supabase } from '../../src/supabase';
import { fetchUserAccessProfile } from '../../src/utils/profileAccess';

vi.mock('../../src/feedback/useFeedback', () => ({ useFeedback: vi.fn() }));
vi.mock('../../src/supabase', () => ({
  supabase: {
    auth: { signInWithPassword: vi.fn(), signOut: vi.fn() },
  },
}));
vi.mock('../../src/utils/profileAccess', () => ({ fetchUserAccessProfile: vi.fn() }));

const showMessage = vi.fn();
const authUser = { id: 'user-id' };

beforeEach(() => {
  vi.resetAllMocks();
  useFeedback.mockReturnValue({ showMessage });
  supabase.auth.signInWithPassword.mockResolvedValue({
    data: { user: authUser, session: {} },
    error: null,
  });
  supabase.auth.signOut.mockResolvedValue({ error: null });
});

function submitLogin(typeButton) {
  const onLogin = vi.fn();
  const beginAuthFlow = vi.fn(() => 1);
  const endAuthFlow = vi.fn();
  render(
    <MemoryRouter>
      <Login onLogin={onLogin} beginAuthFlow={beginAuthFlow} endAuthFlow={endAuthFlow} />
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByRole('button', { name: typeButton }));
  fireEvent.change(screen.getByPlaceholderText('SEU E-MAIL'), { target: { value: 'demo@example.com' } });
  fireEvent.change(screen.getByPlaceholderText('••••••••'), { target: { value: 'test-password' } });
  fireEvent.click(screen.getByRole('button', { name: 'ENTRAR' }));
  return { onLogin, endAuthFlow };
}

it.each([
  ['perfil ausente', /CLIENTE/, null, 'login.profile_not_ready'],
  ['tipo incorreto', /CLIENTE/, { type: 'professional' }, 'login.account_type_mismatch'],
  ['acesso de parceiro', /PROFISSIONAL/, { type: 'professional', professionalRole: 'partner' }, 'login.partner_use_partner_login'],
])('encerra a sessão e mostra o aviso de %s', async (_case, button, profile, messageKey) => {
  fetchUserAccessProfile.mockResolvedValue(profile);
  const { onLogin, endAuthFlow } = submitLogin(button);

  await waitFor(() => expect(endAuthFlow).toHaveBeenCalledExactlyOnceWith(1));
  expect(supabase.auth.signOut).toHaveBeenCalledTimes(1);
  expect(showMessage).toHaveBeenCalledExactlyOnceWith(messageKey);
  expect(onLogin).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'ENTRAR' })).toBeEnabled();
});

it('mantém o aviso de credenciais incorretas quando a autenticação falha', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  supabase.auth.signInWithPassword.mockResolvedValue({
    error: new Error('Invalid login credentials'),
  });
  const { onLogin, endAuthFlow } = submitLogin(/CLIENTE/);

  await waitFor(() => expect(endAuthFlow).toHaveBeenCalledExactlyOnceWith(1));
  expect(showMessage).toHaveBeenCalledExactlyOnceWith('login.credentials_invalid');
  expect(fetchUserAccessProfile).not.toHaveBeenCalled();
  expect(supabase.auth.signOut).not.toHaveBeenCalled();
  expect(onLogin).not.toHaveBeenCalled();
});

it('continua o login quando o perfil corresponde ao acesso escolhido', async () => {
  const profile = {
    type: 'professional', onboardingStatus: 'completed', accessState: 'ready', professionalRole: 'owner',
  };
  fetchUserAccessProfile.mockResolvedValue(profile);
  const { onLogin, endAuthFlow } = submitLogin(/PROFISSIONAL/);

  await waitFor(() => expect(endAuthFlow).toHaveBeenCalledExactlyOnceWith(1));
  expect(onLogin).toHaveBeenCalledExactlyOnceWith(
    authUser, profile.type, profile.onboardingStatus, profile.accessState, profile.professionalRole,
  );
  expect(showMessage).not.toHaveBeenCalled();
  expect(supabase.auth.signOut).not.toHaveBeenCalled();
});
