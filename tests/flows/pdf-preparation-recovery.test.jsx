import { act, fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router';
import FeedbackProvider from '../../src/feedback/FeedbackProvider';
import { dismissFeedback, getFeedbackState } from '../../src/feedback/feedbackStore';
import { ptBR } from '../../src/feedback/messages/ptBR';
import { useHistoryPdfPreparation } from '../../src/features/appointments/useHistoryPdfPreparation';
import HistorySection from '../../src/pages/dashboard/sections/HistorySection';
import BookingsSection from '../../src/pages/clientArea/components/BookingsSection';

const mocks = vi.hoisted(() => ({ load: vi.fn(), defer: vi.fn(), reload: vi.fn(), subscribe: vi.fn() }));
vi.mock('../../src/features/appointments/appointmentPdf', () => ({
  loadHistoryPdfRenderer: mocks.load, createHistoryPdfFile: vi.fn(), shareHistoryPdf: vi.fn(),
}));
vi.mock('../../src/shared/lib/preloadRecovery', async (original) => ({
  ...await original(), deferPreloadReload: mocks.defer, reloadCurrentPage: mocks.reload, subscribePreloadRecovery: mocks.subscribe,
}));
vi.mock('../../src/shared/api/supabase', () => ({ supabase: {} }));

beforeEach(() => {
  while (getFeedbackState().open) dismissFeedback();
  mocks.load.mockReset();
  mocks.defer.mockReset().mockReturnValue(false);
  mocks.reload.mockReset();
  mocks.subscribe.mockReset().mockImplementation(() => vi.fn());
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

function mountSection(kind) {
  return render(<MemoryRouter><FeedbackProvider>
    {kind === 'dashboard'
      ? <HistorySection historyData="2026-12-19" today="2026-12-19" appointmentsHistory={[]} />
      : <BookingsSection groups={{ open: [], completed: [], canceled: [] }} reviewsByBooking={{}} />}
  </FeedbackProvider></MemoryRouter>);
}

it.each(['dashboard', 'client'])('shows the blue automatic recovery notice in %s, even when Vite suppressed the original error', async (kind) => {
  mocks.defer.mockReturnValue(true);
  mocks.load.mockRejectedValue(new TypeError("Cannot destructure property 'jsPDF' of 'undefined'"));
  mountSection(kind);
  const dialog = await screen.findByRole('dialog', { name: 'Preparando o PDF' });
  expect(within(dialog).getByText('Vamos recarregar a página rapidinho para deixar o PDF pronto para quando você precisar. Aguarde um instante.')).toBeVisible();
  expect(getFeedbackState().payload.variant).toBe('info');
  expect(screen.queryByText(ptBR.alerts.pdf_prepare_error.body)).toBeNull();
  expect(mocks.defer).toHaveBeenCalledWith(2000);
  expect(mocks.reload).not.toHaveBeenCalled();
});

it.each(['dashboard', 'client'])('offers a working manual reload when automatic recovery is blocked in %s', async (kind) => {
  mocks.load.mockRejectedValue(new TypeError('Failed to fetch dynamically imported module'));
  mountSection(kind);
  const dialog = await screen.findByRole('dialog', { name: 'PDF indisponível no momento' });
  expect(getFeedbackState().payload.variant).toBe('info');
  expect(within(dialog).getByRole('button', { name: 'Fechar' })).toBeEnabled();
  await act(async () => fireEvent.click(within(dialog).getByRole('button', { name: 'Recarregar' })));
  expect(mocks.reload).toHaveBeenCalledOnce();
});

it('allows closing the manual notice without reloading', async () => {
  mocks.load.mockRejectedValue(new TypeError('Importing a module script failed'));
  mountSection('dashboard');
  const dialog = await screen.findByRole('dialog', { name: 'PDF indisponível no momento' });
  await act(async () => fireEvent.click(within(dialog).getByRole('button', { name: 'Fechar' })));
  expect(mocks.reload).not.toHaveBeenCalled();
  expect(screen.queryByRole('dialog')).toBeNull();
});

it.each(['dashboard', 'client'])('preserves the actual PDF preparation error in %s', async (kind) => {
  mocks.load.mockRejectedValue(new Error('Falha ao carregar a fonte do PDF'));
  mountSection(kind);
  expect(await screen.findByText(ptBR.alerts.pdf_prepare_error.body)).toBeVisible();
  expect(getFeedbackState().payload.variant).toBe('danger');
  expect(mocks.reload).not.toHaveBeenCalled();
});

it('preserves a successfully prepared renderer without an alert', async () => {
  const renderer = { jsPDF: vi.fn(), font: 'font', logo: new Uint8Array() };
  mocks.load.mockResolvedValue(renderer);
  const { result } = renderHook(() => useHistoryPdfPreparation('Histórico'));
  await act(async () => {});
  expect(result.current.renderer).toBe(renderer);
  expect(result.current.failed).toBe(false);
  expect(getFeedbackState().open).toBe(false);
});

it('discards the preparation result and its notice after leaving the section', async () => {
  const pending = Promise.withResolvers();
  mocks.load.mockReturnValue(pending.promise);
  const { unmount } = renderHook(() => useHistoryPdfPreparation('Histórico'));
  unmount();
  await act(async () => pending.reject(new TypeError('Failed to fetch dynamically imported module')));
  expect(getFeedbackState().open).toBe(false);
  expect(mocks.defer).not.toHaveBeenCalled();
});

it('shows recovery before the original import settles and does not duplicate the notice', async () => {
  const pending = Promise.withResolvers();
  mocks.load.mockReturnValue(pending.promise);
  mocks.defer.mockReturnValue(true);
  mountSection('dashboard');
  act(() => mocks.subscribe.mock.calls[0][0]());
  expect(screen.getByRole('dialog', { name: 'Preparando o PDF' })).toBeVisible();
  await act(async () => pending.reject(new TypeError('Failed to fetch dynamically imported module')));
  expect(getFeedbackState().isPaged).toBe(false);
  expect(screen.getAllByRole('dialog')).toHaveLength(1);
});

it.each(['resolve', 'reject'])('ignores a late PDF %s after navigation even before the old section unmounts', async (outcome) => {
  const initialUrl = window.location.href;
  const pending = Promise.withResolvers();
  mocks.load.mockReturnValue(pending.promise);
  const { result, unmount } = renderHook(() => useHistoryPdfPreparation('Histórico'));
  window.history.pushState({ key: 'new-context' }, '', '/other-page');
  await act(async () => {
    if (outcome === 'resolve') pending.resolve({ jsPDF: vi.fn() });
    else pending.reject(new TypeError('Failed to fetch dynamically imported module'));
  });
  expect(result.current.renderer).toBeNull();
  expect(result.current.failed).toBe(false);
  expect(getFeedbackState().open).toBe(false);
  expect(mocks.defer).not.toHaveBeenCalled();
  unmount();
  window.history.replaceState(null, '', initialUrl);
});

it('keeps preparation active when the same page only cleans its query string', async () => {
  const initialUrl = window.location.href;
  window.history.replaceState({ key: 'checkout' }, '', '/dashboard?checkout=done');
  const pending = Promise.withResolvers();
  mocks.load.mockReturnValue(pending.promise);
  const { result, unmount } = renderHook(() => useHistoryPdfPreparation('Histórico'));
  window.history.replaceState({ key: 'clean' }, '', '/dashboard');
  const renderer = { jsPDF: vi.fn() };
  await act(async () => pending.resolve(renderer));
  expect(result.current.renderer).toBe(renderer);
  expect(result.current.failed).toBe(false);
  expect(getFeedbackState().open).toBe(false);
  unmount();
  window.history.replaceState(null, '', initialUrl);
});

it.each([
  'did not return a default export',
  "Cannot read properties of undefined (reading 'default')",
])('keeps an unstructured programming error in the PDF preparation treatment: %s', async (message) => {
  mocks.load.mockRejectedValue(new TypeError(message));
  mountSection('dashboard');
  expect(await screen.findByText(ptBR.alerts.pdf_prepare_error.body)).toBeVisible();
  expect(getFeedbackState().payload.variant).toBe('danger');
  expect(mocks.reload).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: 'Recarregar' })).toBeNull();
});
