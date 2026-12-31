import { act, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useDashboardClients } from '../../src/pages/dashboard/hooks/useDashboardClients';
import ClientsSection from '../../src/pages/dashboard/sections/ClientsSection';
import { dismissFeedback, getFeedbackState } from '../../src/feedback/feedbackStore';
import { ptBR } from '../../src/feedback/messages/ptBR';
import FeedbackProvider from '../../src/feedback/FeedbackProvider';
import { fetchClientsDashboard } from '../../src/pages/dashboard/api/dashboardReportingApi';

vi.mock('../../src/pages/dashboard/api/dashboardReportingApi', () => ({ fetchClientsDashboard: vi.fn() }));
vi.mock('../../src/shared/api/supabase', () => ({ supabase: {} }));

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  act(() => { while (getFeedbackState().open) dismissFeedback(); });
  vi.restoreAllMocks();
});

const cases = [
  [{ code: 'RATE_LIMIT_EXCEEDED' }, 'clients_rate_limit_exceeded', 'clients_rate_limit_exceeded', 'warning'],
  [{ code: 'REQUEST_TIMEOUT' }, 'clients_load_timeout', 'clients_load_more_timeout', 'danger'],
  [new Error('unavailable'), 'clients_load_error', 'clients_load_more_error', 'danger'],
];

it.each(cases)('uses the full client-loading notice from the catalog (%j)', async (error, initialKey, _moreKey, variant) => {
  fetchClientsDashboard.mockRejectedValueOnce(error);
  function View() {
    const state = useDashboardClients({ businessId: 'business' });
    return <ClientsSection {...state} />;
  }
  render(<FeedbackProvider><View /></FeedbackProvider>);
  await screen.findByRole('dialog', { name: 'Clientes' });
  expect(getFeedbackState().payload).toMatchObject({ ...ptBR.dashboard[initialKey], variant });
  expect(getFeedbackState().hasNext).toBe(false);
});

it.each(cases)('uses the pagination notice without losing loaded clients (%j)', async (error, _initialKey, moreKey, variant) => {
  const rows = Array.from({ length: 51 }, (_, index) => ({ client_id: 'client-' + index }));
  fetchClientsDashboard.mockResolvedValueOnce(rows).mockRejectedValueOnce(error);
  const { result } = renderHook(() => useDashboardClients({ businessId: 'business' }));
  await waitFor(() => expect(result.current.clientsLoading).toBe(false));
  expect(result.current.clients).toHaveLength(50);
  await act(async () => result.current.loadMoreClients());
  expect(getFeedbackState().payload).toMatchObject({ ...ptBR.dashboard[moreKey], variant });
  expect(result.current.clients).toHaveLength(50);
  expect(result.current.clientsHasMore).toBe(true);
  expect(result.current.clientsLoadingMore).toBe(false);
});
