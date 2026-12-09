import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { beforeEach, expect, it, vi } from 'vitest';
import SignupClient from '../../src/pages/SignupClient.jsx';
import SignupProfessional from '../../src/pages/SignupProfessional.jsx';
import PartnerSignup from '../../src/pages/PartnerSignup.jsx';
import { supabase } from '../../src/supabase.js';
import { useFeedback } from '../../src/feedback/useFeedback.js';

vi.mock('../../src/supabase.js', () => ({
  supabase: { functions: { invoke: vi.fn() } },
}));

vi.mock('../../src/feedback/useFeedback.js', () => ({ useFeedback: vi.fn() }));

const showMessage = vi.fn();

beforeEach(() => {
  showMessage.mockClear();
  supabase.functions.invoke.mockReset();
  supabase.functions.invoke.mockResolvedValue({ data: { accepted: true }, error: null });
  useFeedback.mockReturnValue({ showMessage, showCustom: vi.fn() });
  window.localStorage.clear();
});

function submit(Form, path) {
  const { container } = render(<MemoryRouter initialEntries={[path]}><Form /></MemoryRouter>);
  fireEvent.change(screen.getByPlaceholderText(/NOME (COMPLETO|PROFISSIONAL)/), { target: { value: 'Pessoa Exemplo' } });
  fireEvent.change(screen.getByPlaceholderText('SEU E-MAIL'), { target: { value: 'cadastro@example.test' } });
  fireEvent.change(screen.getByPlaceholderText('MÍNIMO 7 CARACTERES'), { target: { value: 'senha-de-teste' } });
  fireEvent.submit(container.querySelector('form'));
}

it.each([
  [SignupClient, '/cadastro/cliente', { accountType: 'client' }],
  [SignupProfessional, '/cadastro/profissional?plan=premium', { accountType: 'professional', selectedPlan: 'premium' }],
  [PartnerSignup, '/cadastro/parceiro', { accountType: 'partner' }],
])('encaminha %s ao cadastro privado e mostra o aviso neutro', async (Form, path, account) => {
  submit(Form, path);

  await waitFor(() => expect(supabase.functions.invoke).toHaveBeenCalledExactlyOnceWith('signup', {
    body: { ...account, name: 'Pessoa Exemplo', email: 'cadastro@example.test', password: 'senha-de-teste' },
  }));

  if (Form === PartnerSignup) {
    expect(await screen.findByRole('heading', { name: 'Confira seu e-mail' })).toBeInTheDocument();
  } else {
    await waitFor(() => expect(showMessage).toHaveBeenCalledExactlyOnceWith('signupRequest.received'));
  }
});

it('trata o limite de frequência sem inferir se a conta existe', async () => {
  supabase.functions.invoke.mockResolvedValue({
    data: null,
    error: { context: Response.json({ error: 'rate_limit_exceeded' }, { status: 429 }) },
  });
  submit(SignupClient, '/cadastro/cliente');

  await waitFor(() => expect(showMessage).toHaveBeenCalledExactlyOnceWith('alerts.rate_limit_exceeded'));
});

it.each([
  [SignupClient, '/cadastro/cliente', 413, 'signup_request_too_large', 'signupRequest.request_too_large'],
  [SignupProfessional, '/cadastro/profissional?plan=premium', 400, 'name_too_long', 'signupRequest.name_too_long'],
  [PartnerSignup, '/cadastro/parceiro', 400, 'name_too_long', 'signupRequest.name_too_long'],
])('mostra o aviso específico de tamanho em %s', async (Form, path, status, error, key) => {
  supabase.functions.invoke.mockResolvedValue({
    data: null,
    error: { context: Response.json({ error }, { status }) },
  });
  submit(Form, path);
  await waitFor(() => expect(showMessage).toHaveBeenCalledExactlyOnceWith(key));
});
