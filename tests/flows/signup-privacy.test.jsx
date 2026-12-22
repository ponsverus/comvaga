import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { beforeEach, expect, it, vi } from 'vitest';
import SignupClient from '../../src/pages/signup/SignupClient.jsx';
import SignupProfessional from '../../src/pages/signup/SignupProfessional.jsx';
import PartnerSignup from '../../src/pages/signup/PartnerSignup.jsx';
import { supabase } from '../../src/shared/api/supabase.js';
import { useFeedback } from '../../src/feedback/useFeedback.js';

vi.mock('../../src/shared/api/supabase.js', () => ({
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

function submit(Form, path, name = 'Pessoa Exemplo', username = '') {
  const { container } = render(<MemoryRouter initialEntries={[path]}><Form /></MemoryRouter>);
  fireEvent.change(screen.getByPlaceholderText(/Nome (completo|profissional)/), { target: { value: name } });
  fireEvent.change(screen.getByPlaceholderText('Seu e-mail'), { target: { value: 'cadastro@example.test' } });
  fireEvent.change(screen.getByPlaceholderText('Mínimo 7 caracteres'), { target: { value: 'senha-de-teste' } });
  if (username) fireEvent.change(screen.getByPlaceholderText('Username (opcional)'), { target: { value: username } });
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
  [SignupClient, '/cadastro/cliente', 413, 'signup_request_too_large', ['signupRequest.request_too_large']],
  [SignupProfessional, '/cadastro/profissional?plan=premium', 400, 'name_too_long', ['alerts.text_too_long', { field: 'Nome', limit: 80 }]],
  [PartnerSignup, '/cadastro/parceiro', 400, 'name_too_long', ['alerts.text_too_long', { field: 'Nome', limit: 80 }]],
])('mostra o aviso específico de tamanho em %s', async (Form, path, status, error, notice) => {
  supabase.functions.invoke.mockResolvedValue({
    data: null,
    error: { context: Response.json({ error }, { status }) },
  });
  submit(Form, path);
  await waitFor(() => expect(showMessage).toHaveBeenCalledExactlyOnceWith(...notice));
});

it('usa o mesmo aviso quando a tela rejeita o nome antes de chamar a Edge', async () => {
  submit(SignupClient, '/cadastro/cliente', 'Á'.repeat(81));
  await waitFor(() => expect(showMessage).toHaveBeenCalledExactlyOnceWith('alerts.text_too_long', { field: 'Nome', limit: 80 }));
  expect(supabase.functions.invoke).not.toHaveBeenCalled();
});

it.each([
  [SignupClient, '/cadastro/cliente'],
  [SignupProfessional, '/cadastro/profissional?plan=premium'],
  [PartnerSignup, '/cadastro/parceiro'],
])('orienta sobre o resultado incerto do cadastro em %s', async (Form, path) => {
  vi.useFakeTimers();
  try {
    let finishRequest;
    supabase.functions.invoke.mockReturnValue(new Promise(resolve => { finishRequest = resolve; }));
    submit(Form, path);
    await act(async () => { await vi.advanceTimersByTimeAsync(10000); });
    expect(showMessage).toHaveBeenCalledExactlyOnceWith('signupRequest.request_timeout');
    await act(async () => { finishRequest({ data: { accepted: true }, error: null }); });
    expect(showMessage).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('heading', { name: 'Confira seu e-mail' })).not.toBeInTheDocument();
  } finally {
    vi.useRealTimers();
  }
});

it.each([
  [SignupClient, '/cadastro/cliente'],
  [SignupProfessional, '/cadastro/profissional?plan=premium'],
  [PartnerSignup, '/cadastro/parceiro'],
])('places the username below the name and submits its canonical value: %s', async (Form, path) => {
  submit(Form, path, 'Pessoa Exemplo', '@MY_USERNAME');
  const username = screen.getByPlaceholderText('Username (opcional)');
  const name = screen.getByPlaceholderText(/Nome (completo|profissional)/);
  expect(name.compareDocumentPosition(username) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  await waitFor(() => expect(supabase.functions.invoke).toHaveBeenCalledWith('signup', {
    body: expect.objectContaining({ username: 'my_username' }),
  }));
});
