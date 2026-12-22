import { signInWithIdentifier } from '../../src/features/accountIdentity/signIn';
import { beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import Login from '../../src/pages/auth/Login.jsx';
import { useFeedback } from '../../src/feedback/useFeedback';
import { supabase } from '../../src/shared/api/supabase';
import { fetchUserAccessProfile } from '../../src/shared/lib/auth/profileAccess';

vi.mock('../../src/features/accountIdentity/signIn', () => ({ signInWithIdentifier: vi.fn() }));
vi.mock('../../src/feedback/useFeedback', () => ({ useFeedback: vi.fn() }));
vi.mock('../../src/shared/api/supabase', () => ({
  supabase: {
    auth: { signInWithPassword: vi.fn(), signOut: vi.fn() },
  },
}));
vi.mock('../../src/shared/lib/auth/profileAccess', () => ({ fetchUserAccessProfile: vi.fn() }));

const showMessage = vi.fn();
const authUser = { id: 'user-id' };

beforeEach(() => {
  vi.resetAllMocks();
  useFeedback.mockReturnValue({ showMessage });
  signInWithIdentifier.mockResolvedValue({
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
  fireEvent.change(screen.getByPlaceholderText('E-mail ou username'), { target: { value: 'demo@example.com' } });
  fireEvent.change(screen.getByPlaceholderText('••••••••'), { target: { value: 'test-password' } });
  fireEvent.click(screen.getByRole('button', { name: 'Entrar' }));
  return { onLogin, endAuthFlow };
}

it.each([
  ['perfil ausente', /Cliente/, null, 'login.profile_not_ready'],
  ['tipo incorreto', /Cliente/, { type: 'professional' }, 'login.account_type_mismatch'],
  ['acesso de parceiro', /Profissional/, { type: 'professional', professionalRole: 'partner' }, 'login.partner_use_partner_login'],
])('desconecta o usuario e mostra o aviso de %s', async (_case, button, profile, messageKey) => {
  fetchUserAccessProfile.mockResolvedValue(profile);
  const { onLogin, endAuthFlow } = submitLogin(button);

  await waitFor(() => expect(endAuthFlow).toHaveBeenCalledExactlyOnceWith(1));
  expect(supabase.auth.signOut).toHaveBeenCalledTimes(1);
  expect(showMessage).toHaveBeenCalledExactlyOnceWith(messageKey);
  expect(onLogin).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'Entrar' })).toBeEnabled();
});

it('mantém o aviso de credenciais incorretas quando o login falha', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  signInWithIdentifier.mockResolvedValue({
    error: new Error('Invalid login credentials'),
  });
  const { onLogin, endAuthFlow } = submitLogin(/Cliente/);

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
  const { onLogin, endAuthFlow } = submitLogin(/Profissional/);

  await waitFor(() => expect(endAuthFlow).toHaveBeenCalledExactlyOnceWith(1));
  expect(onLogin).toHaveBeenCalledExactlyOnceWith(
    authUser, profile.type, profile.onboardingStatus, profile.accessState, profile.professionalRole,
  );
  expect(showMessage).not.toHaveBeenCalled();
  expect(supabase.auth.signOut).not.toHaveBeenCalled();
});
