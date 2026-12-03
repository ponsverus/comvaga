import { act, renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { useDashboardBusinessMutations } from '../../src/pages/dashboard/hooks/useDashboardBusinessMutations.js';
import { uploadMedia } from '../../src/utils/uploadMedia.js';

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
  const { result } = renderHook(() => useDashboardBusinessMutations({ business, reloadGallery, uiAlert }));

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
