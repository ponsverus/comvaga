import { useEffect } from 'react';
import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { supabase } from '../../src/supabase';
import { useDashboardRealtime } from '../../src/pages/dashboard/hooks/useDashboardRealtime';

vi.mock('../../src/supabase', () => ({
  supabase: { channel: vi.fn(), removeChannel: vi.fn() },
}));

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

it.each([
  ['INSERT', 1],
  ['UPDATE', 0],
  ['DELETE', 0],
])('atualiza o dashboard para o evento %s', (eventType, notifications) => {
  vi.useFakeTimers();
  const channel = { on: vi.fn().mockReturnThis(), subscribe: vi.fn().mockReturnThis() };
  supabase.channel.mockReturnValue(channel);
  const reloadAppointments = vi.fn();
  const loadOverview = vi.fn();
  const setNotifAppointments = vi.fn();

  const { unmount } = renderHook(() => {
    const { subscribeRealtime } = useDashboardRealtime({
      business: { id: 'business-id' },
      today: '2026-06-10',
      professionals: [{ id: 'professional-id' }],
      reloadAppointments,
      loadOverview,
      setNotifAppointments,
    });
    useEffect(() => subscribeRealtime(), [subscribeRealtime]);
  });

  const onAppointmentChange = channel.on.mock.calls[0][2];
  act(() => onAppointmentChange({ eventType }));
  expect(setNotifAppointments).toHaveBeenCalledTimes(notifications);
  if (notifications) {
    expect(setNotifAppointments.mock.calls[0][0](0)).toBe(1);
  }
  expect(reloadAppointments).not.toHaveBeenCalled();

  act(() => vi.advanceTimersByTime(1200));
  expect(reloadAppointments).toHaveBeenCalledTimes(1);
  expect(loadOverview).toHaveBeenCalledTimes(1);

  unmount();
  expect(supabase.removeChannel).toHaveBeenCalledExactlyOnceWith(channel);
});
