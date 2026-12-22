import { beforeEach, expect, it, vi } from 'vitest';
import { act, render, renderHook, screen } from '@testing-library/react';
import PublicBusinessPreview from '../../src/pages/showcase/components/PublicBusinessPreview.js';
import { useShowcasePresentation } from '../../src/pages/showcase/hooks/useShowcasePresentation.js';
import { useDashboardBusinessMutations } from '../../src/pages/dashboard/hooks/useDashboardBusinessMutations.js';
import { updateBusinessInfo } from '../../src/pages/dashboard/api/dashboardBusinessApi.js';
vi.mock('../../src/shared/api/supabase', () => ({ supabase: {} }));
vi.mock('../../src/pages/dashboard/api/dashboardBusinessApi', () => ({ updateBusinessInfo: vi.fn(), deleteBusinessSafely: vi.fn(), updateBusinessTheme: vi.fn() }));
beforeEach(() => { vi.clearAllMocks(); updateBusinessInfo.mockResolvedValue({}); });
const business = { id: 'business', name: 'Fixture', slug: 'fixture', theme: 'dark', preview_professionals: [] };
it('hides invalid social links in the public preview', () => {
  render(<PublicBusinessPreview business={{ ...business, instagram: 'https://external.example/profile', facebook: 'https://external.example/profile' }} />);
  expect(screen.queryByRole('link', { name: 'Instagram' })).not.toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'Facebook' })).not.toBeInTheDocument();
});
it('renders legitimate profiles with the same canonical URLs', () => {
  render(<PublicBusinessPreview business={{ ...business, instagram: '@instagram', facebook: 'https://facebook.com/people/Fixture/123456' }} />);
  expect(screen.getByRole('link', { name: 'Instagram' })).toHaveAttribute('href', 'https://instagram.com/instagram');
  expect(screen.getByRole('link', { name: 'Facebook' })).toHaveAttribute('href', 'https://facebook.com/profile.php?id=123456');
});
it('applies the shared validator to the interactive Vitrine too', () => {
  const { result } = renderHook(() => useShowcasePresentation({
    business: { ...business, instagram: 'https://external.example/profile', facebook: '@facebook' },
    professionals: [], services: [], reviews: [], galleryItems: [], serverNow: {}, getPublicUrl: () => null,
  }));
  expect(result.current.instagramUrl).toBeNull();
  expect(result.current.facebookUrl).toBe('https://facebook.com/facebook');
});
function config(formInfo = {}) {
  return {
    userId: 'owner', business, getActionScope: () => () => true,
    refreshSavedAction: vi.fn(), uiAlert: vi.fn(), formInfo: { name: 'Fixture', ...formInfo },
  };
}
it.each(['instagram', 'facebook'])('explains invalid %s before saving', async platform => {
  const props = config({ [platform]: 'https://external.example/profile' });
  const { result } = renderHook(() => useDashboardBusinessMutations(props));
  await act(async () => expect(await result.current.saveBusinessInfo()).toBe(false));
  expect(updateBusinessInfo).not.toHaveBeenCalled();
  expect(props.uiAlert).toHaveBeenCalledWith(`alerts.business_${platform}_invalid`, 'warning');
});
it('saves canonical profiles and retains the existing refresh flow', async () => {
  const props = config({ instagram: '@instagram', facebook: 'https://facebook.com/profile.php?id=123456&ref=link' });
  const { result } = renderHook(() => useDashboardBusinessMutations(props));
  await act(async () => expect(await result.current.saveBusinessInfo()).toBe(true));
  expect(updateBusinessInfo).toHaveBeenCalledWith('business', 'owner', expect.objectContaining({ instagram: 'https://instagram.com/instagram', facebook: 'https://facebook.com/profile.php?id=123456' }));
  expect(props.refreshSavedAction).toHaveBeenCalledWith(expect.objectContaining({ successKey: 'dashboard.business_info_updated' }));
});
it.each(['instagram', 'facebook'])('explains the database CHECK rejection for %s', async platform => {
  const props = config({ [platform]: '@valid' });
  updateBusinessInfo.mockRejectedValue({ code: '23514', message: `new row violates check constraint "businesses_${platform}_profile_check"` });
  const { result } = renderHook(() => useDashboardBusinessMutations(props));
  await act(async () => expect(await result.current.saveBusinessInfo()).toBe(false));
  expect(props.uiAlert).toHaveBeenCalledWith(`alerts.business_${platform}_invalid`, 'warning', undefined);
  expect(props.refreshSavedAction).not.toHaveBeenCalled();
});
