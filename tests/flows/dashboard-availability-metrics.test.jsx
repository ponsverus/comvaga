import { act, renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { useDashboardProfessionalMutations } from '../../src/pages/dashboard/hooks/useDashboardProfessionalMutations';
import { updateProfessionalWithAvailability } from '../../src/pages/dashboard/api/dashboardProfessionalsApi';

vi.mock('../../src/pages/dashboard/api/dashboardProfessionalsApi', () => ({
  updateProfessionalWithAvailability: vi.fn().mockResolvedValue({ ok: true }),
}));

it('refreshes metrics after saving availability and retries only the failed metrics read', async () => {
  const refreshOverview = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  const reloadProfessionals = vi.fn().mockResolvedValue([{ id: 'professional' }]);
  const refreshSavedAction = vi.fn();
  const props = {
    business: { id: 'business', owner_id: 'owner' },
    getActionScope: () => () => true,
    checkProfessionalAccess: async () => true,
    refreshSavedAction, refreshOverview, reloadProfessionals,
    formProfessional: { name: 'Nome', availability: [{ day_of_week: 1, is_active: true, start_time: '08:00', end_time: '17:00' }] },
    editingProfessionalId: 'professional',
    setShowEditProfessional: vi.fn(), setEditingProfessionalId: vi.fn(), uiAlert: vi.fn(),
  };
  const { result } = renderHook(() => useDashboardProfessionalMutations(props));
  await act(async () => result.current.updateProfessional({ preventDefault() {} }));
  expect(updateProfessionalWithAvailability).toHaveBeenCalledTimes(1);
  const refresh = refreshSavedAction.mock.calls[0][0].refresh;
  expect(await refresh()).toBe(false);
  expect(await refresh()).toBe(true);
  expect(reloadProfessionals).toHaveBeenCalledTimes(1);
  expect(refreshOverview).toHaveBeenCalledTimes(2);
  expect(updateProfessionalWithAvailability).toHaveBeenCalledTimes(1);
});
