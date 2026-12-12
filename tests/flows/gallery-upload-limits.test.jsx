import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { useDashboardBusinessMutations } from '../../src/pages/dashboard/hooks/useDashboardBusinessMutations.js';
import { uploadMedia } from '../../src/utils/uploadMedia.js';
import { getCurrentSession } from '../../src/utils/authSession.js';
import { useDashboardMutations } from '../../src/pages/dashboard/hooks/useDashboardMutations.js';
import FeedbackProvider from '../../src/feedback/FeedbackProvider.jsx';
import { useFeedback } from '../../src/feedback/useFeedback.js';

vi.mock('../../src/utils/authSession.js', () => ({ getCurrentSession: vi.fn() }));

vi.mock('../../src/pages/dashboard/api/dashboardApi.js', () => ({
  deleteBusinessSafely: vi.fn(),
  deleteGalleryItem: vi.fn(),
  updateBusinessInfo: vi.fn(),
  updateBusinessTheme: vi.fn(),
}));

vi.mock('../../src/utils/media.js', () => ({
  MEDIA_LIMITS: { galleryInputBytes: 1024, galleryMaxDimension: 1600 },
  convertImageToWebp: vi.fn((file) => Promise.resolve(file)),
}));

vi.mock('../../src/utils/uploadMedia.js', () => ({ uploadMedia: vi.fn() }));

const getActionScope = () => () => true;

function useUploadGallery(config) {
  return useDashboardBusinessMutations({
    ...config,
    getActionScope,
    refreshSavedAction: async ({ successKey, successParams, refresh }) => {
      const variant = successKey === 'dashboard.gallery_updated' ? 'success' : 'warning';
      if (successParams) config.uiAlert(successKey, variant, successParams);
      else config.uiAlert(successKey, variant);
      await refresh();
    },
  });
}

it.each([
  ['gallery_daily_limit_reached', 0, undefined, 'dashboard.gallery_daily_limit_reached', 'warning'],
  ['gallery_daily_limit_reached', 1, undefined, 'dashboard.gallery_daily_limit_reached', 'warning'],
  ['gallery_daily_limit_reached', 0, 47, 'dashboard.gallery_daily_limit_reached_with_count', 'warning'],
  ['gallery_daily_limit_reached', 1, 47, 'dashboard.gallery_daily_limit_reached_with_count', 'warning'],
  ['rate_limit_exceeded', 0, undefined, 'alerts.rate_limit_exceeded', 'error'],
  ['rate_limit_exceeded', 1, undefined, 'dashboard.gallery_partial_rate_limit', 'warning'],
])('trata %s após publicar %i imagem(ns) do lote com cota %s', async (code, published, dailyLimit, messageKey, variant) => {
  const business = { id: 'business-1' };
  const reloadGallery = vi.fn();
  const uiAlert = vi.fn();
  const files = ['foto-1.webp', 'foto-2.webp', 'foto-3.webp'].map((name) => new File(['image'], name));
  uploadMedia.mockReset();
  if (published) uploadMedia.mockResolvedValueOnce('gallery-1');
  uploadMedia.mockRejectedValueOnce(Object.assign(new Error(code), { code, dailyLimit }));
  const { result } = renderHook(() => useUploadGallery({ business, reloadGallery, uiAlert }));

  await act(() => result.current.uploadGallery(files));

  expect(uploadMedia).toHaveBeenCalledTimes(published + 1);
  expect(reloadGallery).toHaveBeenCalledTimes(published);
  if (dailyLimit === undefined) {
    expect(uiAlert).toHaveBeenCalledExactlyOnceWith(messageKey, variant);
  } else {
    expect(uiAlert).toHaveBeenCalledExactlyOnceWith(messageKey, variant, { dailyLimit });
  }
  expect(result.current.galleryUploading).toBe(false);
});

it.each([
  [['gallery_upload_pending'], 'dashboard.gallery_upload_pending'],
  [[null, 'gallery_upload_pending'], 'dashboard.gallery_upload_pending'],
  [['gallery_upload_expired'], 'dashboard.gallery_upload_expired'],
  [[null, 'gallery_upload_expired'], 'dashboard.gallery_upload_expired'],
  [['gallery_upload_expired', 'gallery_upload_pending'], 'dashboard.gallery_upload_pending'],
  [[null, 'gallery_upload_expired', 'invalid_image'], 'dashboard.gallery_partial_upload'],
])('trata os resultados %j com %s', async (results, messageKey) => {
  const business = { id: 'business-1' };
  const reloadGallery = vi.fn();
  const uiAlert = vi.fn();
  const files = results.map((_, index) => new File(['image'], `foto-${index + 1}.webp`));
  uploadMedia.mockReset();
  for (const code of results) {
    if (code) {
      uploadMedia.mockRejectedValueOnce(Object.assign(new Error(code), { code }));
    } else {
      uploadMedia.mockResolvedValueOnce('gallery-1');
    }
  }
  const { result } = renderHook(() => useUploadGallery({ business, reloadGallery, uiAlert }));

  await act(() => result.current.uploadGallery(files));

  expect(uploadMedia).toHaveBeenCalledTimes(files.length);
  expect(reloadGallery).toHaveBeenCalledTimes(results.includes(null) ? 1 : 0);
  expect(uiAlert).toHaveBeenCalledExactlyOnceWith(messageKey, 'warning');
  expect(result.current.galleryUploading).toBe(false);
});

it.each([
  ['troca de negócio', 'owner', 3, 'confirmado', 'Envio interrompido'],
  ['saída do painel', 'owner', 3, 'confirmado', 'Envio interrompido'],
  ['saída do painel', 'other-user', 3, 'confirmado', null],
  ['troca de negócio', 'owner', 3, 'REQUEST_TIMEOUT', 'Envio interrompido'],
  ['troca de negócio', 'owner', 2, 'confirmado', null],
  ['troca de negócio', 'owner', 2, 'gallery_upload_error', 'Confira o envio da última foto'],
  ['saída do painel', 'owner', 2, 'REQUEST_TIMEOUT', 'Confira o envio da última foto'],
  ['troca de negócio', 'owner', 2, 'gallery_upload_pending', 'Confira o envio da última foto'],
  ['saída do painel', 'other-user', 2, 'REQUEST_TIMEOUT', null],
])('trata o lote na %s (sessão %s, %i fotos, resultado %s)', async (mode, sessionUserId, fileCount, outcome, warningTitle) => {
  const inFlight = Promise.withResolvers();
  const files = Array.from({ length: fileCount }, (_, index) => new File(['image'], `foto-${index}.webp`));
  uploadMedia.mockReset().mockResolvedValueOnce('first-photo').mockReturnValueOnce(inFlight.promise);
  getCurrentSession.mockClear().mockResolvedValue({ user: { id: sessionUserId } });
  const reloadGallery = vi.fn();

  render(<FeedbackProvider />);
  const { result, rerender, unmount } = renderHook(({ businessId }) => {
    const { showMessage, refreshAfterAction } = useFeedback();
    return useDashboardMutations({
      userId: 'owner',
      business: { id: businessId, owner_id: 'owner' },
      uiAlert: (key) => showMessage(key),
      refreshAfterAction,
      reloadGallery,
    });
  }, { initialProps: { businessId: 'old' } });

  let upload;
  await act(async () => { upload = result.current.uploadGallery(files); });
  await waitFor(() => expect(uploadMedia).toHaveBeenCalledTimes(2));
  if (mode === 'saída do painel') unmount();
  else rerender({ businessId: 'new' });
  await act(async () => {
    if (outcome === 'confirmado') inFlight.resolve('second-photo');
    else inFlight.reject(Object.assign(new Error(outcome), { code: outcome }));
    await upload;
  });

  expect(uploadMedia.mock.calls).toEqual([
    ['gallery', files[0], 'old'],
    ['gallery', files[1], 'old'],
  ]);
  expect(reloadGallery).not.toHaveBeenCalled();
  if (warningTitle) {
    const card = await screen.findByRole('dialog', { name: warningTitle });
    expect(within(card).getByText(/reenvie .*faltando/)).toBeVisible();
    fireEvent.click(within(card).getByRole('button', { name: 'Entendi' }));
  }
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});
