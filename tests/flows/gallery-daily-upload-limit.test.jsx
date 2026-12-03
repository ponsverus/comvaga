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

it.each([0, 1])('avisa sobre a cota após publicar %i imagem(ns) do lote', async (published) => {
  const business = { id: 'business-1' };
  const reloadGallery = vi.fn();
  const uiAlert = vi.fn();
  const files = ['foto-1.webp', 'foto-2.webp', 'foto-3.webp'].map((name) => new File(['image'], name));
  uploadMedia.mockReset();
  if (published) uploadMedia.mockResolvedValueOnce('gallery-1');
  uploadMedia.mockRejectedValueOnce(Object.assign(new Error('Daily limit'), {
    code: 'gallery_daily_limit_reached',
  }));
  const { result } = renderHook(() => useDashboardBusinessMutations({ business, reloadGallery, uiAlert }));

  await act(() => result.current.uploadGallery(files));

  expect(uploadMedia).toHaveBeenCalledTimes(published + 1);
  expect(reloadGallery).toHaveBeenCalledTimes(published);
  expect(uiAlert).toHaveBeenCalledExactlyOnceWith('dashboard.gallery_daily_limit_reached', 'warning');
  expect(result.current.galleryUploading).toBe(false);
});
