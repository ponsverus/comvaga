import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useDashboardDayRollover } from '../../src/pages/dashboard/hooks/useDashboardDayRollover';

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

it('confere a data oficial à meia-noite de São Paulo mesmo com o relógio local em outro horário', async () => {
  const { advance, refreshClock, rerender } = startClock();
  await advance(1999);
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

it('evita repetição em caso de falha e tenta novamente quando a conexão retorna', async () => {
  const { advance, refreshClock } = startClock();
  refreshClock.mockRejectedValueOnce(new Error('Offline'));
  await advance(2000);
  await advance(60_000);
  expect(refreshClock).toHaveBeenCalledTimes(1);

  await act(async () => window.dispatchEvent(new Event('online')));
  expect(refreshClock).toHaveBeenCalledTimes(2);
});
