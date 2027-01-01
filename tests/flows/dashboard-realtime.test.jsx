import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { supabase } from '../../src/shared/api/supabase';
import { useDashboardRealtime } from '../../src/pages/dashboard/hooks/useDashboardRealtime';

vi.mock('../../src/shared/api/supabase', () => ({
  supabase: { channel: vi.fn(), removeChannel: vi.fn() },
}));

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

function startRealtime(activeTab = 'appointments') {
  vi.useFakeTimers();
  const channel = { on: vi.fn().mockReturnThis(), subscribe: vi.fn().mockReturnThis() };
  supabase.channel.mockReturnValue(channel);
  const refreshAppointments = vi.fn().mockResolvedValue(true);
  const refreshOverview = vi.fn().mockResolvedValue(true);
  const setNotifAppointments = vi.fn();
  const hook = renderHook((props) => useDashboardRealtime({
    today: '2026-06-10',
    hasProfessionals: true,
    refreshAppointments,
    refreshOverview,
    setNotifAppointments,
    ...props,
  }), { initialProps: { activeTab, businessId: 'business-id' } });

  return {
    channel, refreshAppointments, refreshOverview, setNotifAppointments, ...hook,
    emit: (eventType, date = '2026-06-11') => act(() => channel.on.mock.lastCall[2]({ eventType, new: { date } })),
    advance: () => act(async () => { await vi.advanceTimersByTimeAsync(1200); }),
  };
}

it('atualiza só a aba aberta e agrupa as novidades das abas fechadas', async () => {
  const realtime = startRealtime('plans');
  realtime.emit('INSERT');
  await realtime.advance();
  realtime.emit('INSERT');
  await realtime.advance();

  expect(realtime.setNotifAppointments).toHaveBeenCalledTimes(2);
  expect(realtime.setNotifAppointments.mock.calls[0][0](0)).toBe(1);
  expect(realtime.refreshAppointments).not.toHaveBeenCalled();
  expect(realtime.refreshOverview).not.toHaveBeenCalled();

  await act(async () => realtime.rerender({ activeTab: 'appointments', businessId: 'business-id' }));
  expect(realtime.refreshAppointments).toHaveBeenCalledTimes(1);
  expect(realtime.refreshOverview).not.toHaveBeenCalled();

  await act(async () => realtime.rerender({ activeTab: 'overview', businessId: 'business-id' }));
  expect(realtime.refreshOverview).toHaveBeenCalledTimes(1);
  await act(async () => realtime.rerender({ activeTab: 'appointments', businessId: 'business-id' }));
  expect(realtime.refreshAppointments).toHaveBeenCalledTimes(1);
  expect(supabase.channel).toHaveBeenCalledTimes(1);

  realtime.unmount();
  expect(supabase.removeChannel).toHaveBeenCalledExactlyOnceWith(realtime.channel);
});

it.each([
  ['INSERT', '2026-06-10'],
  ['INSERT', '2026-06-09'],
  ['UPDATE', '2026-06-11'],
  ['DELETE', undefined],
])('atualiza os cards visíveis no evento %s (%s)', async (eventType, date) => {
  const realtime = startRealtime('plans');
  realtime.emit(eventType, date);
  expect(realtime.refreshOverview).not.toHaveBeenCalled();
  await realtime.advance();

  expect(realtime.refreshOverview).toHaveBeenCalledTimes(1);
  expect(realtime.refreshAppointments).not.toHaveBeenCalled();
  expect(realtime.setNotifAppointments).toHaveBeenCalledTimes(eventType === 'INSERT' ? 1 : 0);

  await act(async () => realtime.rerender({ activeTab: 'overview', businessId: 'business-id' }));
  expect(realtime.refreshOverview).toHaveBeenCalledTimes(1);
});

it('mantém pendente um evento que chegou durante a consulta', async () => {
  const realtime = startRealtime();
  const firstRefresh = Promise.withResolvers();
  realtime.refreshAppointments.mockReturnValueOnce(firstRefresh.promise);

  realtime.emit('INSERT');
  await realtime.advance();
  realtime.emit('INSERT');
  await realtime.advance();
  expect(realtime.refreshAppointments).toHaveBeenCalledTimes(1);

  await act(async () => firstRefresh.resolve(true));
  expect(realtime.refreshAppointments).toHaveBeenCalledTimes(2);
  expect(realtime.refreshOverview).not.toHaveBeenCalled();
});

it('após uma falha, só repete a consulta ao receber outro evento ou voltar à aba', async () => {
  const realtime = startRealtime();
  realtime.refreshAppointments.mockRejectedValueOnce(new Error('Falha na consulta'));
  realtime.emit('INSERT');
  await realtime.advance();
  await realtime.advance();
  expect(realtime.refreshAppointments).toHaveBeenCalledTimes(1);

  realtime.rerender({ activeTab: 'plans', businessId: 'business-id' });
  await act(async () => realtime.rerender({ activeTab: 'appointments', businessId: 'business-id' }));
  expect(realtime.refreshAppointments).toHaveBeenCalledTimes(2);
});

it('descarta eventos e consultas do canal anterior ao trocar de negócio', async () => {
  const realtime = startRealtime();
  const firstRefresh = Promise.withResolvers();
  realtime.refreshAppointments.mockReturnValueOnce(firstRefresh.promise);
  const onPreviousChange = realtime.channel.on.mock.lastCall[2];

  realtime.emit('INSERT');
  await realtime.advance();
  const [{ isActive }] = realtime.refreshAppointments.mock.lastCall;
  expect(isActive()).toBe(true);

  realtime.rerender({ activeTab: 'appointments', businessId: 'other-business' });
  expect(isActive()).toBe(false);
  act(() => onPreviousChange({ eventType: 'INSERT' }));
  await act(async () => firstRefresh.resolve(false));
  await realtime.advance();

  expect(realtime.refreshAppointments).toHaveBeenCalledTimes(1);
  expect(realtime.setNotifAppointments).toHaveBeenCalledTimes(1);
  expect(supabase.channel).toHaveBeenLastCalledWith('appointments:other-business');
});

it('atualiza os cards ao restabelecer o canal e só recarrega a agenda quando ela é aberta', async () => {
  const realtime = startRealtime('plans');
  await act(async () => realtime.rerender({
    activeTab: 'plans', businessId: 'business-id', partnerProfessionalId: 'partner',
  }));
  const oldStatus = realtime.channel.subscribe.mock.calls[0][0];
  const onStatus = realtime.channel.subscribe.mock.lastCall[0];

  expect(realtime.channel.on.mock.lastCall[1].filter).toBe('professional_id=eq.partner');
  act(() => {
    oldStatus('SUBSCRIBED');
    oldStatus('SUBSCRIBED');
    onStatus('SUBSCRIBED');
  });
  await realtime.advance();
  expect(realtime.refreshOverview).not.toHaveBeenCalled();

  act(() => {
    onStatus('CHANNEL_ERROR');
    onStatus('SUBSCRIBED');
  });
  await realtime.advance();
  expect(realtime.refreshOverview).toHaveBeenCalledTimes(1);
  expect(realtime.refreshAppointments).not.toHaveBeenCalled();
  expect(realtime.setNotifAppointments).not.toHaveBeenCalled();

  await act(async () => realtime.rerender({
    activeTab: 'appointments', businessId: 'business-id', partnerProfessionalId: 'partner',
  }));
  expect(realtime.refreshAppointments).toHaveBeenCalledTimes(1);
});

it('mantém o canal ativo na virada do dia e recarrega a agenda com a nova data', async () => {
  const realtime = startRealtime();
  const firstRefresh = Promise.withResolvers();
  realtime.refreshAppointments.mockReturnValueOnce(firstRefresh.promise);
  realtime.emit('UPDATE');
  await realtime.advance();

  await act(async () => realtime.rerender({
    activeTab: 'appointments', businessId: 'business-id', today: '2026-06-11',
  }));
  await act(async () => firstRefresh.resolve(false));

  expect(supabase.channel).toHaveBeenCalledTimes(1);
  expect(realtime.refreshAppointments).toHaveBeenCalledTimes(2);
  realtime.emit('INSERT', '2026-06-11');
  await realtime.advance();
  expect(realtime.refreshOverview).toHaveBeenCalledTimes(2);
});

it.each([
  ['2027-01-01', '2026-12-31', '2026-12-30'],
  ['2024-03-01', '2024-02-29', '2024-02-28'],
  ['2026-03-01', '2026-02-28', '2026-02-27'],
])('preserva os cards de ontem na virada do calendário (%s)', async (today, yesterday, older) => {
  const realtime = startRealtime('plans');
  await act(async () => realtime.rerender({ activeTab: 'plans', businessId: 'business-id', today }));
  realtime.emit('INSERT', older);
  await realtime.advance();
  expect(realtime.refreshOverview).not.toHaveBeenCalled();
  realtime.emit('INSERT', yesterday);
  await realtime.advance();
  expect(realtime.refreshOverview).toHaveBeenCalledTimes(1);
});
