import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useDashboardDayRollover } from '../../src/pages/dashboard/hooks/useDashboardDayRollover';

vi.mock('../../src/shared/api/supabase', () => ({ supabase: {} }));

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function startClock({ hidden = false } = {}) {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-31T07:15:00.000Z'));
  const visibility = vi.spyOn(document, 'hidden', 'get').mockReturnValue(hidden);
  const refreshClock = vi.fn().mockResolvedValue(undefined);
  const beforeMidnight = {
    ts: '2026-12-31T23:59:58.286539',
    date: '2026-12-31',
    receivedAt: Date.now(),
  };
  const hook = renderHook((serverNow) => useDashboardDayRollover({
    serverNow, enabled: true, refreshClock,
  }), { initialProps: beforeMidnight });
  return {
    ...hook, refreshClock, visibility,
    advance: (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms); }),
  };
}

it('confere a data oficial à meia-noite de SP mesmo com o relógio local em outro horário', async () => {
  const { advance, refreshClock, rerender } = startClock();
  await advance(1713);
  expect(refreshClock).not.toHaveBeenCalled();

  await advance(1);
  expect(refreshClock).toHaveBeenCalledTimes(1);

  rerender({ ts: '2027-01-01T00:00:00.000', date: '2027-01-01', receivedAt: Date.now() });
  await advance(6 * 60 * 60 * 1000);
  expect(refreshClock).toHaveBeenCalledTimes(1);
});

it('espera o painel voltar a ficar visível e evita consultas simultâneas', async () => {
  const { advance, refreshClock, visibility } = startClock({ hidden: true });
  const pending = Promise.withResolvers();
  refreshClock.mockReturnValueOnce(pending.promise);
  await advance(60 * 60 * 1000);
  expect(refreshClock).not.toHaveBeenCalled();

  visibility.mockReturnValue(false);
  act(() => {
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('online'));
  });
  expect(refreshClock).toHaveBeenCalledTimes(1);
  await act(async () => pending.resolve());
});

it('tenta uma vez após 45 segundos e aguarda outro sinal se a segunda consulta falhar', async () => {
  const { advance, refreshClock } = startClock();
  refreshClock.mockRejectedValueOnce(new Error('Offline')).mockRejectedValueOnce(new Error('Offline'));
  await advance(1714);
  expect(refreshClock).toHaveBeenCalledTimes(1);

  await advance(44_999);
  expect(refreshClock).toHaveBeenCalledTimes(1);
  await advance(1);
  expect(refreshClock).toHaveBeenCalledTimes(2);

  await advance(2 * 60_000);
  expect(refreshClock).toHaveBeenCalledTimes(2);
  await act(async () => window.dispatchEvent(new Event('online')));
  expect(refreshClock).toHaveBeenCalledTimes(3);
});

it('faz a tentativa pendente ao voltar para a aba se o prazo passou enquanto estava oculta', async () => {
  const { advance, refreshClock, visibility } = startClock();
  refreshClock.mockRejectedValueOnce(new Error('Offline'));
  await advance(1714);
  visibility.mockReturnValue(true);
  await advance(45_000);
  expect(refreshClock).toHaveBeenCalledTimes(1);

  visibility.mockReturnValue(false);
  await act(async () => document.dispatchEvent(new Event('visibilitychange')));
  expect(refreshClock).toHaveBeenCalledTimes(2);
});

it('cancela a tentativa agendada se a rede voltar antes dos 45 segundos', async () => {
  const { advance, refreshClock } = startClock();
  refreshClock.mockRejectedValueOnce(new Error('Offline'));
  await advance(1714);
  await advance(10_000);

  await act(async () => window.dispatchEvent(new Event('online')));
  expect(refreshClock).toHaveBeenCalledTimes(2);

  await advance(45_000);
  expect(refreshClock).toHaveBeenCalledTimes(2);
});
