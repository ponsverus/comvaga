import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useDashboardServiceMutations } from '../../src/pages/dashboard/hooks/useDashboardServiceMutations.js';
import { insertService, updateServiceById } from '../../src/pages/dashboard/api/dashboardApi.js';

vi.mock('../../src/pages/dashboard/api/dashboardApi.js', () => ({
  activateService: vi.fn(),
  deleteServiceSafely: vi.fn(),
  deactivateService: vi.fn(),
  insertService: vi.fn(),
  updateServiceById: vi.fn(),
}));

function props() {
  return {
    business: { id: 'n1' },
    businessGroup: 'services',
    reloadServices: vi.fn(),
    checkProfessionalAccess: vi.fn().mockResolvedValue(true),
    uiAlert: vi.fn().mockResolvedValue(undefined),
    uiConfirm: vi.fn(),
    formService: { name: 'Corte', duration_minutes: '30', price: '', offer_price: '', professional_id: 'p1' },
    setFormService: vi.fn(),
    services: [{ id: 'e1', professional_id: 'p1' }],
    editingServiceId: 'e1',
    setEditingServiceId: vi.fn(),
    setShowNewService: vi.fn(),
    lockAction: vi.fn(),
    unlockAction: vi.fn(),
    getBillingErrorKey: vi.fn().mockReturnValue(null),
  };
}

beforeEach(() => vi.clearAllMocks());

describe('Validar o valor da entrega', () => {
  it.each(['createService', 'updateService'])('%s mostra o aviso de valor inválido sem gravar', async (action) => {
    const config = props();
    const { result } = renderHook(() => useDashboardServiceMutations(config));

    await act(async () => result.current[action]({ preventDefault: vi.fn() }));

    expect(config.uiAlert).toHaveBeenCalledExactlyOnceWith('dashboard.service_price_invalid', 'error');
    expect(insertService).not.toHaveBeenCalled();
    expect(updateServiceById).not.toHaveBeenCalled();
    expect(result.current.submittingService).toBe(false);
  });
});

it('envia ao banco o preço e a duração nos campos esperados', async () => {
  const config = props();
  config.formService.price = '50.00';
  config.formService.offer_price = '35.00';
  const { result } = renderHook(() => useDashboardServiceMutations(config));

  await act(async () => result.current.createService({ preventDefault: vi.fn() }));

  expect(insertService).toHaveBeenCalledExactlyOnceWith({
    name: 'CORTE',
    professional_id: 'p1',
    duration_minutes: 30,
    price: 50,
    offer_price: 35,
    is_active: true,
    business_id: 'n1',
  });
  expect(config.uiAlert).toHaveBeenCalledExactlyOnceWith('dashboard.business.services.service_created', 'success');
});
