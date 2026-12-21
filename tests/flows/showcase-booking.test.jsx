
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { useShowcaseBooking } from '../../src/pages/showcase/hooks/useShowcaseBooking.js';
import { fetchShowcaseServiceById } from '../../src/pages/showcase/api/showcaseApi.js';

vi.mock('../../src/pages/showcase/api/showcaseApi.js', () => ({ fetchShowcaseServiceById: vi.fn() }));

const ana = { id: 'p1', name: 'Ana' };
const corte = { id: 'e1', professional_id: 'p1', name: 'Corte', price: 100, offer_price: 80, duration_minutes: 30, is_active: true };
const barba = { id: 'e2', professional_id: 'p1', name: 'Barba', price: 40, duration_minutes: 20, is_active: true };

function config(overrides = {}) {
  return {
    user: { id: 'cliente-1' }, userType: 'client', todayISO: '2026-11-16',
    fetchNowFromDb: vi.fn(), confirmKey: vi.fn().mockResolvedValue(true), alertKey: vi.fn(),
    navigate: vi.fn(), location: { pathname: '/v/teste', key: 'a', state: {} },
    loading: false, business: { id: 'n1' }, businessNameLabel: 'Barbearia', professionals: [ana],
    services: [corte, barba], counterPlural: 'trabalhos',
    buildGoogleCalendarUrl: vi.fn().mockReturnValue('https://calendar.google.com/teste'),
    buildIcsEvent: vi.fn().mockReturnValue({ filename: 'evento.ics', content: 'BEGIN:VCALENDAR' }),
    calendarPlatformMode: 'ics', billingStatus: { booking_allowed: true },
    ...overrides,
  };
}

beforeEach(() => vi.clearAllMocks());

describe('Fluxo simulado de escolha e abertura do agendamento', () => {
  it('cliente autenticado inicia agendamento sem chamar o banco', async () => {
    const props = config();
    const { result } = renderHook(() => useShowcaseBooking(props));
    await act(async () => result.current.handleBookNow(ana, [corte]));
    expect(result.current.flow.step).toBe('booking');
    expect(result.current.flow.professional).toEqual(ana);
    expect(result.current.combinedService.price).toBe(80);
    expect(props.confirmKey).not.toHaveBeenCalled();
    expect(fetchShowcaseServiceById).not.toHaveBeenCalled();
  });

  it('impede agendamento quando o plano bloqueia', async () => {
    const props = config({ billingStatus: { booking_allowed: false } });
    const { result } = renderHook(() => useShowcaseBooking(props));
    await act(async () => result.current.handleBookNow(ana, [corte]));
    expect(result.current.flow.step).toBe('idle');
    expect(props.alertKey).toHaveBeenCalledWith('schedule_blocked');
  });

  it('solicita login ao visitante e navega se autorizado', async () => {
    const props = config({ user: null, userType: null });
    const { result } = renderHook(() => useShowcaseBooking(props));
    await act(async () => result.current.handleBookNow(ana, [corte]));
    expect(result.current.flow.step).toBe('idle');
    expect(props.confirmKey).toHaveBeenCalledOnce();
    expect(props.navigate).toHaveBeenCalledWith('/login');
  });

  it('impede uso profissional sem agendamento assistido', async () => {
    const props = config({ userType: 'professional' });
    const { result } = renderHook(() => useShowcaseBooking(props));
    await act(async () => result.current.handleBookNow(ana, [corte]));
    expect(result.current.flow.step).toBe('idle');
    expect(props.alertKey).toHaveBeenCalledWith('schedule_only_client');
  });

  it('busca horario oficial quando ausente', async () => {
    const props = config({ todayISO: null });
    const { result } = renderHook(() => useShowcaseBooking(props));
    await act(async () => result.current.handleBookNow(ana, [corte]));
    expect(props.fetchNowFromDb).toHaveBeenCalledOnce();
    expect(result.current.flow.step).toBe('booking');
  });

  it('falha ao consultar horario oficial interrompe agendamento', async () => {
    const props = config({ todayISO: null, fetchNowFromDb: vi.fn().mockRejectedValue(new Error('sem horário')) });
    const { result } = renderHook(() => useShowcaseBooking(props));
    await act(async () => result.current.handleBookNow(ana, [corte]));
    expect(result.current.flow.step).toBe('idle');
    expect(props.alertKey).toHaveBeenCalledWith('schedule_time_unavailable');
  });

  it('combina trabalhos e soma tempo e valores de oferta', async () => {
    const { result } = renderHook(() => useShowcaseBooking(config()));
    await act(async () => result.current.handleBookNow(ana, [corte, barba]));
    expect(result.current.combinedService).toMatchObject({
      name: '2 trabalhos', duration_minutes: 50, price: 120, service_ids: ['e1', 'e2'],
    });
  });

  it.each([['client', {}], ['professional', { assistedBooking: { clientId: 'client' } }]])('blocks an oversized selection before opening the calendar (%s)', async (userType, state) => {
    const props = config({ userType, location: { pathname: '/v/teste', key: 'a', state } });
    const { result } = renderHook(() => useShowcaseBooking(props));
    await act(async () => result.current.handleBookNow(ana, [{ ...corte, duration_minutes: 600 }, { ...barba, duration_minutes: 401 }]));
    expect(props.alertKey).toHaveBeenCalledExactlyOnceWith('booking_duration_limit_exceeded');
    expect(result.current.flow.step).toBe('idle');
  });

  it('keeps the selection available for correction when its total exceeds 1000', async () => {
    const props = config();
    const { result } = renderHook(() => useShowcaseBooking(props));
    await act(async () => result.current.handleToggleSelectedService(ana, { ...corte, duration_minutes: 600 }));
    await act(async () => result.current.handleToggleSelectedService(ana, { ...barba, duration_minutes: 401 }));
    act(() => result.current.handleConfirmSelectedServices());
    expect(props.alertKey).toHaveBeenCalledWith('booking_duration_limit_exceeded');
    expect(result.current.selectedServices).toHaveLength(2);
    expect(result.current.flow.step).toBe('idle');
    await act(async () => result.current.handleToggleSelectedService(ana, barba));
    act(() => result.current.handleConfirmSelectedServices());
    expect(result.current.combinedService.duration_minutes).toBe(600);
  });

  it('accepts a combined duration of exactly 1000 minutes', async () => {
    const props = config();
    const { result } = renderHook(() => useShowcaseBooking(props));
    await act(async () => result.current.handleBookNow(ana, [{ ...corte, duration_minutes: 600 }, { ...barba, duration_minutes: 400 }]));
    expect(result.current.combinedService.duration_minutes).toBe(1000);
    expect(props.alertKey).not.toHaveBeenCalled();
  });

  it('escolhe dois trabalhos e confirma para o calendario', async () => {
    const { result } = renderHook(() => useShowcaseBooking(config()));
    await act(async () => result.current.handleToggleSelectedService(ana, corte));
    await act(async () => result.current.handleToggleSelectedService(ana, barba));
    expect(result.current.hasSelectedServices).toBe(true);
    expect(result.current.selectedServices.map((item) => item.id)).toEqual(['e1', 'e2']);
    act(() => result.current.handleConfirmSelectedServices());
    expect(result.current.flow.step).toBe('booking');
    expect(result.current.combinedService).toMatchObject({ duration_minutes: 50, price: 120 });
    expect(result.current.hasSelectedServices).toBe(false);
  });

  it('fecha formulario e retorna ao estado inicial', async () => {
    const { result } = renderHook(() => useShowcaseBooking(config()));
    await act(async () => result.current.handleBookNow(ana, [corte]));
    act(() => result.current.closeBooking());
    expect(result.current.flow.step).toBe('idle');
  });

  it('reagendamento busca trabalho simulado fora do cache', async () => {
    fetchShowcaseServiceById.mockResolvedValue(corte);
    const props = config({ services: [], location: { pathname: '/v/teste', key: 'rebook', state: { rebook: { professionalId: 'p1', serviceId: 'e1' } } } });
    const { result } = renderHook(() => useShowcaseBooking(props));
    await waitFor(() => expect(result.current.flow.step).toBe('booking'));
    expect(fetchShowcaseServiceById).toHaveBeenCalledWith({ professionalId: 'p1', serviceId: 'e1' });
    expect(props.navigate).toHaveBeenCalledWith('/v/teste', { replace: true, state: {} });
  });
});
