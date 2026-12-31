import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import BookingCalendar from '../../src/pages/showcase/booking/BookingCalendar.jsx';
import { supabase } from '../../src/shared/api/supabase.js';
import { invokeProtectedAction } from '../../src/shared/api/protectedAction.js';
import { ptBR } from '../../src/feedback/messages/ptBR.js';
import { discardFeedbackByPresentation, enqueueFeedback, getFeedbackState } from '../../src/feedback/feedbackStore.js';
import { useFeedback } from '../../src/feedback/useFeedback.js';
import ShowcaseFeedbackOverlay from '../../src/pages/showcase/components/ShowcaseFeedbackOverlay.jsx';

vi.mock('../../src/shared/api/supabase.js', () => ({ supabase: { rpc: vi.fn() } }));
vi.mock('../../src/shared/lib/auth/authSession.js', () => ({ withAuthRetry: vi.fn((request) => request()) }));
vi.mock('../../src/shared/api/protectedAction.js', () => ({ invokeProtectedAction: vi.fn() }));

const base = {
  professional: { id: 'p1', name: 'Ana', availability: [{ day_of_week: 1, is_active: true }] },
  service: { id: 'e1', name: 'Corte', duration_minutes: 30, price: 100 },
  todayISO: '2026-11-16', businessId: 'n1', actorUserId: 'cliente1',
  onClose: vi.fn(), onConfirm: vi.fn(), onAlert: vi.fn(),
};

const slots = (time = '09:00') => ({
  label: time, is_heat: false, is_lightning: false,
  start_time: time, end_time: '09:30',
});

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

beforeEach(() => {
  vi.clearAllMocks();
  supabase.rpc.mockResolvedValue({ data: [slots()], error: null });
  invokeProtectedAction.mockResolvedValue({ data: [{ start_time: '09:00', end_time: '09:30' }], error: null });
});

afterEach(() => {
  act(() => discardFeedbackByPresentation('showcase'));
});

describe('Calendário de agendamento com backend totalmente simulado', () => {
  it.each([[4, 'invalid_booking_duration'], [1001, 'booking_duration_limit_exceeded']])('explains invalid total %s before querying slots', async (minutes, key) => {
    const onAlert = vi.fn();
    render(<BookingCalendar {...base} service={{ ...base.service, duration_minutes: minutes }} onAlert={onAlert} />);
    fireEvent.click(screen.getByRole('button', { name: /16 de novembro de 2026/i }));
    await waitFor(() => expect(onAlert).toHaveBeenCalledWith(expect.objectContaining({ body: ptBR.showcase.schedule_errors[key], variant: 'warning' })));
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it.each(['invalid_booking_duration', 'booking_duration_limit_exceeded'])('preserves the duration error returned by the slots RPC (%s)', async (key) => {
    const onAlert = vi.fn();
    supabase.rpc.mockResolvedValueOnce({ data: null, error: { code: 'P0001', message: key } });
    render(<BookingCalendar {...base} onAlert={onAlert} />);
    fireEvent.click(screen.getByRole('button', { name: /16 de novembro de 2026/i }));
    await waitFor(() => expect(onAlert).toHaveBeenCalledWith(expect.objectContaining({ body: ptBR.showcase.schedule_errors[key], variant: 'warning' })));
  });

  it('queries slots for exactly 1000 minutes without adding the buffer in the front', async () => {
    render(<BookingCalendar {...base} service={{ ...base.service, duration_minutes: 1000 }} />);
    fireEvent.click(screen.getByRole('button', { name: /16 de novembro de 2026/i }));
    await waitFor(() => expect(supabase.rpc).toHaveBeenCalledWith('get_booking_slots', expect.objectContaining({ p_service_minutes: 1000 })));
  });
  it.each([undefined, []])('usa dias úteis quando falta disponibilidade (%j)', (availability) => {
    render(<BookingCalendar {...base} professional={{ ...base.professional, availability }} />);
    expect(screen.getByRole('button', { name: /16 de novembro de 2026/i })).toBeEnabled();
    expect(screen.getByRole('button', { name: /20 de novembro de 2026/i })).toBeEnabled();
    expect(screen.getByRole('button', { name: /21 de novembro de 2026/i })).toBeDisabled();
  });

  it('preserva dias desativados quando a disponibilidade está preenchida', () => {
    render(<BookingCalendar {...base} professional={{ ...base.professional, availability: [
      { day_of_week: 1, is_active: false },
      { day_of_week: 5, is_active: false },
    ] }} />);
    expect(screen.getByRole('button', { name: /16 de novembro de 2026/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /20 de novembro de 2026/i })).toBeDisabled();
  });

  it('usa os dias definidos pelo profissional mesmo recebidos fora de ordem', () => {
    render(<BookingCalendar {...base} professional={{ ...base.professional, availability: [
      { day_of_week: 5, is_active: true },
      { day_of_week: 1, is_active: true },
    ] }} />);
    expect(screen.getByRole('button', { name: /16 de novembro de 2026/i })).toBeEnabled();
    expect(screen.getByRole('button', { name: /20 de novembro de 2026/i })).toBeEnabled();
    expect(screen.getByRole('button', { name: /17 de novembro de 2026/i })).toBeDisabled();
  });

  it('exibe o valor efetivo fornecido ao calendário', () => {
    render(<BookingCalendar {...base} service={{ ...base.service, effective_price: 80 }} />);

    expect(screen.getByText(/R\$ 80,00/)).toBeInTheDocument();
  });

  it('abre como diálogo, identifica os controles e devolve o foco ao fechar', () => {
    function Launcher() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>Abrir calendário</button>
          {open && <BookingCalendar {...base} onClose={() => setOpen(false)} />}
        </>
      );
    }

    render(<Launcher />);
    const trigger = screen.getByRole('button', { name: 'Abrir calendário' });
    trigger.focus();
    fireEvent.click(trigger);

    const dialog = screen.getByRole('dialog', { name: 'Agendamento Corte' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(screen.getByRole('button', { name: 'Fechar calendário' })).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Próximo mês' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'segunda-feira, 16 de novembro de 2026' })).toHaveAttribute('aria-current', 'date');

    fireEvent(dialog, new Event('cancel', { bubbles: true, cancelable: true }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();

    fireEvent.click(trigger);
    fireEvent.mouseDown(screen.getByRole('dialog'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it('mantém o fechamento bloqueado enquanto aguarda retorno do agendamento', async () => {
    const pending = deferred();
    const onClose = vi.fn();
    invokeProtectedAction.mockReturnValue(pending.promise);
    render(<BookingCalendar {...base} onClose={onClose} />);

    fireEvent.click(screen.getByRole('button', { name: /16 de novembro de 2026/i }));
    fireEvent.click(await screen.findByRole('button', { name: /09:00/ }));
    fireEvent.click(screen.getByRole('button', { name: /confirmar agendamento/i }));

    const closeButton = screen.getByRole('button', { name: 'Fechar calendário' });
    expect(closeButton).toHaveAttribute('aria-disabled', 'true');
    closeButton.focus();
    expect(closeButton).toHaveFocus();
    fireEvent.click(closeButton);
    fireEvent(screen.getByRole('dialog'), new Event('cancel', { bubbles: true, cancelable: true }));
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => { pending.resolve({ data: [{ start_time: '09:00', end_time: '09:30' }], error: null }); });
    expect(closeButton).toHaveAttribute('aria-disabled', 'false');
  });

  it('mostra o erro de horário oficial em tela cheia e permite fechar o calendário', () => {
    const onClose = vi.fn();
    render(<BookingCalendar {...base} todayISO={null} officialTimeUnavailable onClose={onClose} />);
    const alert = screen.getByRole('dialog', { name: 'Horário oficial indisponível' });
    expect(within(alert).getByText(ptBR.showcase.schedule_time_unavailable.body)).toBeVisible();
    expect(screen.queryByRole('button', { name: /16 de novembro de 2026/i })).not.toBeInTheDocument();
    fireEvent.mouseDown(alert);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(within(alert).getByRole('button', { name: 'Fechar' }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('bloqueia tentativas simultâneas e permite tentar de novo se o horário continuar indisponível', async () => {
    const pending = deferred();
    const onRetryOfficialTime = vi.fn(() => pending.promise);
    const { rerender } = render(
      <BookingCalendar {...base} todayISO={null} officialTimeUnavailable onRetryOfficialTime={onRetryOfficialTime} />,
    );
    const alert = screen.getByRole('dialog', { name: 'Horário oficial indisponível' });
    fireEvent.click(within(alert).getByRole('button', { name: 'Tentar novamente' }));
    const retrying = within(alert).getByRole('button', { name: 'Verificando...' });
    expect(retrying).toBeDisabled();
    fireEvent.click(retrying);
    expect(onRetryOfficialTime).toHaveBeenCalledOnce();

    await act(async () => { pending.reject(new Error('Horário indisponível')); });
    expect(within(alert).getByRole('button', { name: 'Tentar novamente' })).toBeEnabled();
    rerender(<BookingCalendar {...base} onRetryOfficialTime={onRetryOfficialTime} />);
    expect(screen.queryByRole('dialog', { name: 'Horário oficial indisponível' })).not.toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Agendamento Corte' })).toBeVisible();
  });

  it('volta ao mês oficial quando o horário chega e mantém a troca de mês', () => {
    const { rerender } = render(<BookingCalendar {...base} todayISO={null} officialTimeUnavailable />);

    rerender(<BookingCalendar {...base} />);
    expect(screen.getByText('nov 2026')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /16 de novembro de 2026/i })).toHaveAttribute('aria-current', 'date');

    fireEvent.click(screen.getByRole('button', { name: 'Próximo mês' }));
    expect(screen.getByText('dez 2026')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Próximo mês' }));
    expect(screen.getByText('jan 2027')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Mês anterior' }));
    expect(screen.getByText('dez 2026')).toBeInTheDocument();

    rerender(<BookingCalendar {...base} todayISO="2026-11-17" />);
    expect(screen.getByText('nov 2026')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /17 de novembro de 2026/i })).toHaveAttribute('aria-current', 'date');
  });

  it.each([
    ['2026-12-31', 'jun 2027', '2027-06-29', /29 de junho de 2027/i, /30 de junho de 2027/i, 6],
    ['2026-12-03', 'jun 2027', '2027-06-01', /\b1 de junho de 2027/i, /\b2 de junho de 2027/i, 6],
    ['2026-12-02', 'mai 2027', '2027-05-31', /31 de maio de 2027/i, null, 5],
    ['2027-09-03', 'mar 2028', '2028-03-01', /\b1 de março de 2028/i, /\b2 de março de 2028/i, 6],
  ])('limita o calendário a 180 dias inclusivos a partir de %s', async (todayISO, monthLabel, maxISO, maxLabel, outsideLabel, months) => {
    const professional = {
      ...base.professional,
      availability: Array.from({ length: 7 }, (_, day_of_week) => ({ day_of_week, is_active: true })),
    };
    render(<BookingCalendar {...base} todayISO={todayISO} professional={professional} />);

    const next = screen.getByRole('button', { name: 'Próximo mês' });
    for (let i = 0; i < months; i += 1) {
      expect(next).toBeEnabled();
      fireEvent.click(next);
    }
    expect(screen.getByText(monthLabel)).toBeInTheDocument();
    expect(next).toBeDisabled();
    fireEvent.click(next);
    expect(screen.getByText(monthLabel)).toBeInTheDocument();

    if (outsideLabel) {
      const outside = screen.getByRole('button', { name: outsideLabel });
      expect(outside).toBeDisabled();
      fireEvent.click(outside);
    }
    expect(supabase.rpc).not.toHaveBeenCalled();
    const boundary = screen.getByRole('button', { name: maxLabel });
    expect(boundary).toBeEnabled();
    fireEvent.click(boundary);
    await waitFor(() => expect(supabase.rpc).toHaveBeenCalledWith('get_booking_slots', expect.objectContaining({ p_date: maxISO })));

    fireEvent.click(await screen.findByRole('button', { name: /09:00/ }));
    fireEvent.click(screen.getByRole('button', { name: /confirmar agendamento/i }));
    await waitFor(() => expect(invokeProtectedAction).toHaveBeenCalledWith('create_booking', expect.objectContaining({ p_date: maxISO })));
  });

  it('preserva a data e o horário escolhidos ao navegar e retornar ao mês', async () => {
    render(<BookingCalendar {...base} />);
    fireEvent.click(screen.getByRole('button', { name: /16 de novembro de 2026/i }));
    fireEvent.click(await screen.findByRole('button', { name: /09:00/ }));

    fireEvent.click(screen.getByRole('button', { name: 'Próximo mês' }));
    fireEvent.click(screen.getByRole('button', { name: 'Mês anterior' }));

    expect(screen.getByRole('button', { name: /16 de novembro de 2026/i })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: /09:00/ })).toHaveAttribute('aria-pressed', 'true');
    expect(supabase.rpc).toHaveBeenCalledTimes(1);
  });

  it('consulta com o profissional e o tempo atuais depois que o trabalho muda', async () => {
    const oldRequest = deferred();
    supabase.rpc.mockReturnValueOnce(oldRequest.promise)
      .mockResolvedValueOnce({ data: [slots('10:00')], error: null });
    const { rerender } = render(<BookingCalendar {...base} />);
    fireEvent.click(screen.getByRole('button', { name: /16 de novembro de 2026/i }));

    rerender(<BookingCalendar
      {...base}
      professional={{ ...base.professional, id: 'p2' }}
      service={{ ...base.service, id: 'e2', duration_minutes: 60 }}
    />);
    fireEvent.click(screen.getByRole('button', { name: /23 de novembro de 2026/i }));
    expect(supabase.rpc).toHaveBeenLastCalledWith('get_booking_slots', {
      p_professional_id: 'p2', p_date: '2026-11-23', p_service_minutes: 60, p_margin_minutes: 5, p_mode: 'all',
    });
    expect(await screen.findByRole('button', { name: /10:00/ })).toBeInTheDocument();

    await act(async () => { oldRequest.resolve({ data: [slots()], error: null }); });
    expect(screen.queryByRole('button', { name: /09:00/ })).not.toBeInTheDocument();
  });

  it('consulta horários simulados após escolher uma data', async () => {
    render(<BookingCalendar {...base} />);
    fireEvent.click(screen.getByRole('button', { name: /16 de novembro de 2026/i }));
    await waitFor(() => expect(supabase.rpc).toHaveBeenCalledWith('get_booking_slots', {
      p_professional_id: 'p1', p_date: '2026-11-16', p_service_minutes: 30, p_margin_minutes: 5, p_mode: 'all',
    }));
    expect(await screen.findByRole('button', { name: /09:00/ })).toBeInTheDocument();
  });

  it('seleciona horário e confirma sem gravar no banco', async () => {
    const onConfirm = vi.fn();
    render(<BookingCalendar {...base} onConfirm={onConfirm} />);
    fireEvent.click(screen.getByRole('button', { name: /16 de novembro de 2026/i }));
    fireEvent.click(await screen.findByRole('button', { name: /09:00/ }));
    fireEvent.click(screen.getByRole('button', { name: /confirmar agendamento/i }));
    await waitFor(() => expect(invokeProtectedAction).toHaveBeenCalledWith('create_booking', {
      p_business_id: 'n1', p_professional_id: 'p1', p_service_id: 'e1', p_date: '2026-11-16', p_start_time: '09:00',
    }));
    await waitFor(() => expect(onConfirm).toHaveBeenCalledWith({ start: '09:00', end: '09:30', label: '09:00', dateISO: '2026-11-16' }));
  });

  it('sinaliza falha de checagem na abertura da Vitrine sem declarar sucesso.', async () => {
    const onConfirm = vi.fn();
    const onAlert = vi.fn();
    invokeProtectedAction.mockResolvedValue({ data: null, error: new Error('falha simulada') });
    render(<BookingCalendar {...base} onConfirm={onConfirm} onAlert={onAlert} />);
    fireEvent.click(screen.getByRole('button', { name: /16 de novembro de 2026/i }));
    fireEvent.click(await screen.findByRole('button', { name: /09:00/ }));
    fireEvent.click(screen.getByRole('button', { name: /confirmar agendamento/i }));
    await waitFor(() => expect(onAlert).toHaveBeenCalledWith({
      title: 'Agendamento', body: ptBR.showcase.schedule_errors.unexpected,
      variant: 'danger', buttonText: 'OK',
    }));
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('avisa falta de horários sem aplicar tema escuro.', async () => {
    const onAlert = vi.fn();
    supabase.rpc.mockResolvedValue({ data: [], error: null });
    render(<BookingCalendar {...base} onAlert={onAlert} activeTheme="light" />);
    fireEvent.click(screen.getByRole('button', { name: /16 de novembro de 2026/i }));
    await waitFor(() => expect(onAlert).toHaveBeenCalledWith({
      title: 'Horários', body: ptBR.showcase.schedule_errors.no_slots,
      variant: 'warning', buttonText: 'OK',
    }));
    expect(onAlert.mock.calls[0][0]).not.toHaveProperty('screen');
  });

  it('avisa falta de carregamento sem aplicar tema escuro.', async () => {
    const onAlert = vi.fn();
    supabase.rpc.mockRejectedValue(new Error('falha de rede simulada'));
    render(<BookingCalendar {...base} onAlert={onAlert} activeTheme="light" />);
    fireEvent.click(screen.getByRole('button', { name: /16 de novembro de 2026/i }));
    await waitFor(() => expect(onAlert).toHaveBeenCalledWith({
      title: 'Horários', body: ptBR.showcase.schedule_errors.slots_load_error,
      variant: 'danger', buttonText: 'OK',
    }));
    expect(onAlert.mock.calls[0][0]).not.toHaveProperty('screen');
  });

  it('ignora aviso de horários vazios que chega depois de fechar o calendário', async () => {
    const pending = deferred();
    const onAlert = vi.fn();
    supabase.rpc.mockReturnValue(pending.promise);
    const { unmount } = render(<BookingCalendar {...base} onAlert={onAlert} />);
    fireEvent.click(screen.getByRole('button', { name: /16 de novembro de 2026/i }));
    await waitFor(() => expect(supabase.rpc).toHaveBeenCalledTimes(1));
    unmount();
    await act(async () => { pending.resolve({ data: [], error: null }); });
    expect(onAlert).not.toHaveBeenCalled();
  });

  it('ignora falha de rede que chega depois de fechar o calendário', async () => {
    const pending = deferred();
    const onAlert = vi.fn();
    supabase.rpc.mockReturnValue(pending.promise);
    const { unmount } = render(<BookingCalendar {...base} onAlert={onAlert} />);
    fireEvent.click(screen.getByRole('button', { name: /16 de novembro de 2026/i }));
    await waitFor(() => expect(supabase.rpc).toHaveBeenCalledTimes(1));
    unmount();
    await act(async () => { pending.reject(new Error('rede indisponível')); });
    expect(onAlert).not.toHaveBeenCalled();
  });

  it('ignora erro de retorno que chega depois de fechar o calendário.', async () => {
    const pending = deferred();
    const onAlert = vi.fn();
    invokeProtectedAction.mockReturnValue(pending.promise);
    const { unmount } = render(<BookingCalendar {...base} onAlert={onAlert} />);
    fireEvent.click(screen.getByRole('button', { name: /16 de novembro de 2026/i }));
    fireEvent.click(await screen.findByRole('button', { name: /09:00/ }));
    fireEvent.click(screen.getByRole('button', { name: /confirmar agendamento/i }));
    await waitFor(() => expect(invokeProtectedAction).toHaveBeenCalledTimes(1));
    unmount();
    await act(async () => { pending.resolve({ data: null, error: new Error('falha tardia') }); });
    expect(onAlert).not.toHaveBeenCalled();
  });

  it('confirma agendamento assistido com vários trabalhos e usa o fim do último', async () => {
    const onConfirm = vi.fn();
    invokeProtectedAction.mockResolvedValue({
      data: [{ start_time: '09:00', end_time: '09:30' }, { start_time: '09:30', end_time: '10:00' }], error: null,
    });
    render(<BookingCalendar
      {...base}
      service={{ ...base.service, service_ids: ['e1', 'e2'], duration_minutes: 60 }}
      assistedBooking assistedClientId="cliente-assistido" onConfirm={onConfirm}
    />);
    fireEvent.click(screen.getByRole('button', { name: /16 de novembro de 2026/i }));
    fireEvent.click(await screen.findByRole('button', { name: /09:00/ }));
    fireEvent.click(screen.getByRole('button', { name: /confirmar agendamento/i }));
    await waitFor(() => expect(invokeProtectedAction).toHaveBeenCalledWith('create_multiple_assisted_bookings', {
      p_client_id: 'cliente-assistido', p_business_id: 'n1', p_professional_id: 'p1',
      p_service_ids: ['e1', 'e2'], p_date: '2026-11-16', p_start_time: '09:00',
    }));
    await waitFor(() => expect(onConfirm).toHaveBeenCalledWith({
      start: '09:00', end: '10:00', label: '09:00', dateISO: '2026-11-16',
    }));
  });

  it('ignora horários de uma data anterior quando a resposta chega depois', async () => {
    const first = deferred();
    const second = deferred();
    supabase.rpc.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    render(<BookingCalendar {...base} />);
    fireEvent.click(screen.getByRole('button', { name: /16 de novembro de 2026/i }));
    fireEvent.click(screen.getByRole('button', { name: /23 de novembro de 2026/i }));
    await act(async () => {
      second.resolve({ data: [slots('10:00')], error: null });
      first.resolve({ data: [slots('09:00')], error: null });
    });
    expect(screen.getByRole('button', { name: /10:00/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /09:00/ })).not.toBeInTheDocument();
  });

  it('omite aviso de falha de uma data antiga ao selecionar outra.', async () => {
    const first = deferred();
    const second = deferred();
    const onAlert = vi.fn();
    supabase.rpc.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    render(<BookingCalendar {...base} onAlert={onAlert} />);
    fireEvent.click(screen.getByRole('button', { name: /16 de novembro de 2026/i }));
    fireEvent.click(screen.getByRole('button', { name: /23 de novembro de 2026/i }));
    await act(async () => {
      second.resolve({ data: [slots('10:00')], error: null });
      first.reject(new Error('erro antigo'));
    });
    expect(screen.getByRole('button', { name: /10:00/ })).toBeInTheDocument();
    expect(onAlert).not.toHaveBeenCalled();
  });

  it('reconsulta horários após erro de horário expirado e emite aviso para a Vitrine', async () => {
    const onAlert = vi.fn();
    invokeProtectedAction.mockResolvedValue({ data: null, error: new Error('booking_slot_expired') });
    render(<BookingCalendar {...base} onAlert={onAlert} />);
    fireEvent.click(screen.getByRole('button', { name: /16 de novembro de 2026/i }));
    fireEvent.click(await screen.findByRole('button', { name: /09:00/ }));
    fireEvent.click(screen.getByRole('button', { name: /confirmar agendamento/i }));
    await waitFor(() => expect(supabase.rpc).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(onAlert).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      title: 'Agendamento', body: ptBR.showcase.schedule_errors.slot_expired,
      variant: 'warning', buttonText: 'OK',
    })));
  });

  it.each([
    ['invalid duration', 'invalid_booking_duration', 'P0001', {}, 'invalid_booking_duration'],
    ['combined duration limit', 'booking_duration_limit_exceeded', 'P0001', {}, 'booking_duration_limit_exceeded'],
    ['intervalo do profissional', 'booking_conflicts_with_break', 'P0001', {}, 'booking_conflicts_with_break'],
    ['folga do profissional', 'day_off_schedule', 'P0001', {}, 'day_off_schedule'],
    ['atendimento desativado durante a reserva', 'invalid_service', 'P0001', {}, 'invalid_service'],
    ['atendimento desativado no fluxo assistido', 'invalid_service', 'P0001',
      { assistedBooking: true, assistedClientId: 'cliente-assistido' }, 'invalid_service'],
    ['profissional indisponível', 'professional_inactive', 'P0001', {}, 'professional_inactive'],
    ['perfil do próprio cliente', 'invalid_client', 'P0001', {}, 'invalid_client'],
    ['perfil do cliente no fluxo assistido', 'invalid_client', 'P0001',
      { assistedBooking: true, assistedClientId: 'cliente-assistido' }, 'invalid_assisted_client'],
    ['tempo de espera do cliente', 'Timeout (booking-confirm) em 8000ms', 'REQUEST_TIMEOUT', {}, 'connection'],
    ['falha de rede do cliente', 'Failed to fetch', 'FETCH_ERROR', {}, 'connection'],
    ['tempo de espera do agendamento assistido', 'Timeout (booking-confirm) em 8000ms', 'REQUEST_TIMEOUT',
      { assistedBooking: true, assistedClientId: 'cliente-assistido' }, 'assisted_connection'],
    ['falha de rede do agendamento assistido em lote', 'Failed to fetch', 'FETCH_ERROR',
      { assistedBooking: true, assistedClientId: 'cliente-assistido',
        service: { ...base.service, service_ids: ['e1', 'e2'], duration_minutes: 60 } }, 'assisted_connection'],
    ['horário reservado por outra pessoa', 'conflicting key value violates exclusion constraint', '23P01', {}, 'slot_conflict'],
    ['agenda bloqueada pelo plano', 'blocked: active subscription or payment method required for new bookings',
      'P0001', {}, 'plan_blocked'],
    ['erro desconhecido com termos genéricos', 'operation blocked because of an unrelated conflict', 'P0001', {}, 'unexpected'],
  ])('mostra o aviso correspondente ao confirmar com %s', async (_label, message, code, props, expectedKey) => {
    const onAlert = vi.fn();
    invokeProtectedAction.mockResolvedValue({ data: null, error: { message, code } });
    render(<BookingCalendar {...base} {...props} onAlert={onAlert} />);

    fireEvent.click(screen.getByRole('button', { name: /16 de novembro de 2026/i }));
    fireEvent.click(await screen.findByRole('button', { name: /09:00/ }));
    fireEvent.click(screen.getByRole('button', { name: /confirmar agendamento/i }));

    await waitFor(() => expect(onAlert).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Agendamento', body: ptBR.showcase.schedule_errors[expectedKey],
    })));
    expect(base.onConfirm).not.toHaveBeenCalled();
    if (expectedKey === 'invalid_service') {
      expect(onAlert).toHaveBeenCalledWith(expect.objectContaining({ variant: 'warning' }));
    }
    if (expectedKey === 'assisted_connection') {
      const notice = onAlert.mock.lastCall[0];
      expect(notice.body).toMatch(/Dashboard.*Agendamentos/);
      expect(notice.body).not.toContain('Minha Área');
      expect(invokeProtectedAction).toHaveBeenCalledTimes(1);
    }
    if (expectedKey === 'connection') {
      expect(onAlert.mock.lastCall[0].body).toContain('Minha Área');
      expect(invokeProtectedAction).toHaveBeenCalledTimes(1);
    }
  });

  function CalendarWithShowcaseFeedback() {
    const { showCustom } = useFeedback();
    return (
      <>
        <BookingCalendar {...base} onAlert={(notice) => showCustom({ ...notice, presentation: 'showcase' })} />
        <ShowcaseFeedbackOverlay />
      </>
    );
  }

  async function rejectBookingThenRefresh(error) {
    const update = deferred();
    supabase.rpc.mockResolvedValueOnce({ data: [slots()], error: null }).mockReturnValueOnce(update.promise);
    invokeProtectedAction.mockResolvedValue({ data: null, error });
    const view = render(<CalendarWithShowcaseFeedback />);
    fireEvent.click(screen.getByRole('button', { name: /16 de novembro de 2026/i }));
    fireEvent.click(await screen.findByRole('button', { name: /09:00/ }));
    fireEvent.click(screen.getByRole('button', { name: /confirmar agendamento/i }));
    await screen.findByRole('dialog', { name: 'Agendamento' });
    await waitFor(() => expect(supabase.rpc).toHaveBeenCalledTimes(2));
    return { update, view };
  }

  it('pagina a falta de horários quando o aviso de intervalo ainda está aberto', async () => {
    const { update } = await rejectBookingThenRefresh(new Error('booking_conflicts_with_break'));
    const first = screen.getByRole('dialog', { name: 'Agendamento' });
    expect(within(first).getByText(ptBR.showcase.schedule_errors.booking_conflicts_with_break)).toBeVisible();
    expect(within(first).getByRole('button', { name: 'OK' })).toBeEnabled();

    await act(async () => {
      enqueueFeedback({ type: 'message', presentation: 'showcase', title: 'Outro aviso' });
      update.resolve({ data: [], error: null });
    });
    const next = within(first).getByRole('button', { name: 'Próxima' });
    expect(next).toHaveFocus();
    fireEvent.click(next);
    let second = screen.getByRole('dialog', { name: 'Horários' });
    expect(within(second).getByText(ptBR.showcase.schedule_errors.no_slots)).toBeVisible();
    fireEvent.click(within(second).getByRole('button', { name: 'Anterior' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Agendamento' })).getByRole('button', { name: 'Próxima' }));
    second = screen.getByRole('dialog', { name: 'Horários' });
    fireEvent.click(within(second).getByRole('button', { name: 'OK' }));
    expect(screen.getByRole('dialog', { name: 'Outro aviso' })).toBeVisible();
  });

  it('abre a falha da consulta separadamente após fechar o aviso de horário reservado', async () => {
    const { update } = await rejectBookingThenRefresh({ code: '23P01' });
    const first = screen.getByRole('dialog', { name: 'Agendamento' });
    expect(within(first).getByText(ptBR.showcase.schedule_errors.slot_conflict)).toBeVisible();
    fireEvent.click(within(first).getByRole('button', { name: 'OK' }));

    await act(async () => update.reject(new Error('falha na recara dos horários')));
    const second = await screen.findByRole('dialog', { name: 'Horários' });
    expect(within(second).getByText(ptBR.showcase.schedule_errors.slots_load_error)).toBeVisible();
    expect(within(second).getByRole('button', { name: 'OK' })).toBeEnabled();
    expect(within(second).queryByRole('button', { name: 'Anterior' })).not.toBeInTheDocument();
  });

  it('mantém só o aviso de horário expirado quando a nova consulta encontra vagas', async () => {
    const { update } = await rejectBookingThenRefresh(new Error('booking_slot_expired'));
    await act(async () => update.resolve({ data: [slots('10:00')], error: null }));
    const first = screen.getByRole('dialog', { name: 'Agendamento' });
    expect(within(first).queryByRole('button', { name: 'Próxima' })).not.toBeInTheDocument();
    fireEvent.click(within(first).getByRole('button', { name: 'OK' }));
    expect(await screen.findByRole('button', { name: /10:00/ })).toBeVisible();
    expect(screen.queryByRole('dialog', { name: 'Horários' })).not.toBeInTheDocument();
  });

  it('ignora o resultado da recarga anterior quando outra data é selecionada após fechar o aviso', async () => {
    const { update } = await rejectBookingThenRefresh(new Error('booking_slot_expired'));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Agendamento' })).getByRole('button', { name: 'OK' }));
    supabase.rpc.mockResolvedValueOnce({ data: [slots('10:00')], error: null });
    fireEvent.click(screen.getByRole('button', { name: /23 de novembro de 2026/i }));
    expect(await screen.findByRole('button', { name: /10:00/ })).toBeVisible();
    await act(async () => update.resolve({ data: [], error: null }));
    expect(screen.queryByRole('dialog', { name: 'Horários' })).not.toBeInTheDocument();
  });

  it('ignora a falha na recarga dos horários quando o calendário já foi fechado', async () => {
    const { update, view } = await rejectBookingThenRefresh(new Error('booking_slot_expired'));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Agendamento' })).getByRole('button', { name: 'OK' }));
    view.unmount();
    await act(async () => update.reject(new Error('falha após fechar')));
    expect(getFeedbackState().open).toBe(false);
  });
});
