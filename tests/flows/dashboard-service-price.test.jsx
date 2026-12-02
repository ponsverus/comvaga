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

describe.each(['createService', 'updateService'])('%s', (action) => {
  it.each([
    ['preço obrigatório', { price: '' }, 'dashboard.service_price_invalid'],
    ['oferta igual ao preço', { offer_price: '50.00' }, 'dashboard.service_offer_price_invalid'],
    ['duração obrigatória', { duration_minutes: '' }, 'dashboard.service_duration_invalid'],
    ['profissional obrigatório', { professional_id: '' }, 'dashboard.business.services.service_professional_required'],
  ])('mostra o aviso de %s diretamente e impede o salvamento', async (_case, fields, messageKey) => {
    const config = props();
    Object.assign(config.formService, { price: '50.00' }, fields);
    const { result } = renderHook(() => useDashboardServiceMutations(config));

    await act(async () => result.current[action]({ preventDefault: vi.fn() }));

    expect(config.uiAlert).toHaveBeenCalledExactlyOnceWith(messageKey, 'error');
    expect(config.getBillingErrorKey).not.toHaveBeenCalled();
    expect(insertService).not.toHaveBeenCalled();
    expect(updateServiceById).not.toHaveBeenCalled();
    expect(result.current.submittingService).toBe(false);
  });

  it('usa o alerta genérico quando uma falha de gravação menciona a oferta', async () => {
    const config = props();
    config.formService.price = '50.00';
    const isCreate = action === 'createService';
    const save = isCreate ? insertService : updateServiceById;
    save.mockRejectedValueOnce(new Error('Falha na gravação da oferta.'));
    const { result } = renderHook(() => useDashboardServiceMutations(config));

    await act(async () => result.current[action]({ preventDefault: vi.fn() }));

    expect(save).toHaveBeenCalledTimes(1);
    expect(config.uiAlert).toHaveBeenCalledExactlyOnceWith(
      isCreate ? 'dashboard.business.services.service_create_error' : 'dashboard.business.services.service_update_error',
      'error',
    );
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
