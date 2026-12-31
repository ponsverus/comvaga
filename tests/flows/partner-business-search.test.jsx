import { act, renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { usePartnerBusinessSearch } from '../../src/pages/business/hooks/usePartnerBusinessSearch';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('../../src/shared/api/supabase', () => ({ supabase: { rpc } }));
vi.mock('../../src/shared/lib/auth/authSession', () => ({ withAuthRetry: (run) => run() }));

it('aplica apenas o resultado da busca atual por parcerias', async () => {
  vi.useFakeTimers();
  try {
    const previous = Promise.withResolvers();
    const current = Promise.withResolvers();
    rpc.mockReturnValueOnce(previous.promise).mockReturnValueOnce(current.promise);
    const feedback = { showMessage: vi.fn() };
    const { result } = renderHook(() => usePartnerBusinessSearch(feedback));

    act(() => result.current.handleSearchChange({ target: { value: 'primeiro' } }));
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(rpc).toHaveBeenCalledWith('search_partner_businesses', { p_term: 'primeiro', p_limit: 10 });

    act(() => result.current.handleSearchChange({ target: { value: 'atual' } }));
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(rpc).toHaveBeenLastCalledWith('search_partner_businesses', { p_term: 'atual', p_limit: 10 });

    await act(async () => current.resolve({ data: [{ business_id: 'current' }] }));
    await act(async () => previous.reject(new Error('Consulta anterior indisponivel')));
    expect(result.current.searchRows).toEqual([{ business_id: 'current' }]);
    expect(result.current.searching).toBe(false);
    expect(feedback.showMessage).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

it('uses the catalog when the current business search fails', async () => {
  vi.useFakeTimers();
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    rpc.mockRejectedValueOnce(new Error('unavailable'));
    const feedback = { showMessage: vi.fn() };
    const { result } = renderHook(() => usePartnerBusinessSearch(feedback));
    act(() => result.current.handleSearchChange({ target: { value: 'negocio' } }));
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(feedback.showMessage).toHaveBeenCalledExactlyOnceWith('partnerBusinessCenter.search_error');
    expect(result.current.searchFailed).toBe(true);
  } finally {
    vi.useRealTimers();
    log.mockRestore();
  }
});
