import { StrictMode } from 'react';
import { saveBookingIntent, getBookingIntent } from '../../src/features/booking/bookingIntent.js';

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

beforeEach(() => {
  vi.clearAllMocks();
  fetchShowcaseServiceById.mockReset();
  localStorage.clear();
});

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


function resumeConfig(overrides = {}) {
  saveBookingIntent({ path: '/v/teste', businessId: 'n1', professionalId: 'p1', serviceId: 'e1' });
  return config({ location: { pathname: '/v/teste', key: 'resume', state: { resumeBooking: true } }, ...overrides });
}

describe('Booking intent after authentication', () => {
  it('stores the visitor choice without booking a slot', async () => {
    const props = config({ user: null, userType: null });
    const { result } = renderHook(() => useShowcaseBooking(props));
    await act(async () => result.current.handleToggleSelectedService(ana, corte));
    expect(getBookingIntent()).toMatchObject({ path: '/v/teste', businessId: 'n1', professionalId: 'p1', serviceId: 'e1' });
    expect(props.navigate).toHaveBeenCalledWith('/login');
    expect(result.current.flow.step).toBe('idle');
  });

  it('keeps a declined login free of pending intent', async () => {
    const props = config({ user: null, confirmKey: vi.fn().mockResolvedValue(false) });
    const { result } = renderHook(() => useShowcaseBooking(props));
    await act(async () => result.current.handleBookNow(ana, [corte]));
    expect(getBookingIntent()).toBeNull();
    expect(props.navigate).not.toHaveBeenCalled();
  });

  it('fetches current service data and opens the calendar once in StrictMode', async () => {
    const fresh = { ...corte, price: 130, offer_price: null, duration_minutes: 45 };
    fetchShowcaseServiceById.mockResolvedValue(fresh);
    const props = resumeConfig();
    const { result } = renderHook(() => useShowcaseBooking(props), { wrapper: StrictMode });
    await waitFor(() => expect(result.current.flow.step).toBe('booking'));
    expect(result.current.combinedService).toMatchObject({ price: 130, duration_minutes: 45 });
    expect(result.current.flow.lastSlot).toBeNull();
    expect(getBookingIntent()).toBeNull();
    expect(props.navigate).toHaveBeenCalledExactlyOnceWith('/v/teste', { replace: true, state: {} });
  });

  it.each([null, { ...corte, is_active: false }, { ...corte, professional_id: 'other' }, { ...corte, business_id: 'other' }])('handles unavailable service %s', async (service) => {
    fetchShowcaseServiceById.mockResolvedValue(service);
    const props = resumeConfig();
    const { result } = renderHook(() => useShowcaseBooking(props));
    await waitFor(() => expect(props.alertKey).toHaveBeenCalledWith('booking_resume_unavailable'));
    expect(result.current.flow.step).toBe('idle');
    expect(getBookingIntent()).toBeNull();
  });

  it('preserves intent after a lookup failure and retries on a fresh mount', async () => {
    fetchShowcaseServiceById.mockRejectedValueOnce(new Error('offline')).mockResolvedValue(corte);
    const props = resumeConfig();
    const first = renderHook(() => useShowcaseBooking(props));
    await waitFor(() => expect(props.alertKey).toHaveBeenCalledWith('booking_resume_error'));
    expect(getBookingIntent()).not.toBeNull();
    first.rerender();
    expect(fetchShowcaseServiceById).toHaveBeenCalledTimes(1);
    first.unmount();
    const second = renderHook(() => useShowcaseBooking(props));
    await waitFor(() => expect(second.result.current.flow.step).toBe('booking'));
    expect(getBookingIntent()).toBeNull();
  });

  it('ignores a late response after leaving the Vitrine', async () => {
    let resolve;
    fetchShowcaseServiceById.mockImplementation(() => new Promise(done => { resolve = done; }));
    const props = resumeConfig();
    const { result, rerender } = renderHook(p => useShowcaseBooking(p), { initialProps: props });
    rerender({ ...props, business: { id: 'n2' }, location: { pathname: '/v/outro', key: 'b', state: {} } });
    await act(async () => resolve(corte));
    expect(result.current.flow.step).toBe('idle');
    expect(props.navigate).not.toHaveBeenCalled();
    expect(props.alertKey).not.toHaveBeenCalled();
  });

  it('lets a new manual selection supersede an outstanding resume', async () => {
    let resolve;
    fetchShowcaseServiceById.mockImplementation(() => new Promise(done => { resolve = done; }));
    const props = resumeConfig();
    const { result } = renderHook(() => useShowcaseBooking(props));
    await act(async () => result.current.handleBookNow(ana, [barba]));
    await act(async () => resolve(corte));
    expect(result.current.combinedService.id).toBe('e2');
    expect(props.navigate).not.toHaveBeenCalled();
    expect(getBookingIntent()).toBeNull();
  });

  it('does not resume for professional accounts', () => {
    const props = resumeConfig({ userType: 'professional' });
    const { result } = renderHook(() => useShowcaseBooking(props));
    expect(result.current.flow.step).toBe('idle');
    expect(fetchShowcaseServiceById).not.toHaveBeenCalled();
  });

  it('honors the current billing restriction', () => {
    const props = resumeConfig({ billingStatus: { booking_allowed: false } });
    const { result } = renderHook(() => useShowcaseBooking(props));
    expect(props.alertKey).toHaveBeenCalledWith('schedule_blocked');
    expect(result.current.flow.step).toBe('idle');
    expect(getBookingIntent()).toBeNull();
    expect(fetchShowcaseServiceById).not.toHaveBeenCalled();
  });
});

it('waits for the initial service load before resuming', async () => {
  fetchShowcaseServiceById.mockResolvedValue(corte);
  const props = resumeConfig({ loading: true });
  const { result, rerender } = renderHook(p => useShowcaseBooking(p), { initialProps: props });
  expect(fetchShowcaseServiceById).not.toHaveBeenCalled();
  expect(getBookingIntent()).not.toBeNull();
  rerender({ ...props, loading: false });
  await waitFor(() => expect(result.current.flow.step).toBe('booking'));
});

it('explains when the selected professional is no longer available', () => {
  const props = resumeConfig({ professionals: [] });
  const { result } = renderHook(() => useShowcaseBooking(props));
  expect(props.alertKey).toHaveBeenCalledWith('booking_resume_unavailable');
  expect(result.current.flow.step).toBe('idle');
  expect(getBookingIntent()).toBeNull();
});

it('does not save a login choice after leaving its original context', async () => {
  let resolve;
  const props = config({ user: null, confirmKey: vi.fn(() => new Promise(done => { resolve = done; })) });
  const { result, rerender } = renderHook(p => useShowcaseBooking(p), { initialProps: props });
  let login;
  act(() => { login = result.current.handleBookNow(ana, [corte]); });
  rerender({ ...props, location: { pathname: '/v/outro', key: 'b', state: {} } });
  await act(async () => { resolve(true); await login; });
  expect(getBookingIntent()).toBeNull();
  expect(props.navigate).not.toHaveBeenCalled();
});

describe('Client batch capacity', () => {
  const items = Array.from({ length: 11 }, (_, i) => ({ ...corte, id: `batch-${i}`, duration_minutes: 5 }));
  it('keeps ten selected items and rejects the eleventh before the calendar', async () => {
    const props = config();
    const { result } = renderHook(() => useShowcaseBooking(props));
    for (const item of items) await act(async () => result.current.handleToggleSelectedService(ana, item));
    expect(result.current.selectedServices).toHaveLength(10);
    expect(props.alertKey).toHaveBeenCalledWith('booking_item_limit_exceeded');
    await act(async () => result.current.handleToggleSelectedService(ana, items[0]));
    expect(result.current.selectedServices).toHaveLength(9);
    await act(async () => result.current.handleToggleSelectedService(ana, items[10]));
    expect(result.current.selectedServices).toHaveLength(10);
  });
  it('keeps the cap when additions arrive together before a render', async () => {
    const { result } = renderHook(() => useShowcaseBooking(config()));
    await act(async () => Promise.all(items.map(item => result.current.handleToggleSelectedService(ana, item))));
    expect(result.current.selectedServices).toHaveLength(10);
  });
  it('rejects direct opening with eleven items while preserving the assisted policy', async () => {
    const props = config();
    const client = renderHook(() => useShowcaseBooking(props));
    await act(async () => client.result.current.handleBookNow(ana, items));
    expect(client.result.current.flow.step).toBe('idle');
    expect(props.alertKey).toHaveBeenCalledWith('booking_item_limit_exceeded');
    const assisted = renderHook(() => useShowcaseBooking(config({ userType: 'professional', location: { state: { assistedBooking: { clientId: 'client' } } } })));
    await act(async () => assisted.result.current.handleBookNow(ana, items));
    expect(assisted.result.current.flow.step).toBe('booking');
  });
});
