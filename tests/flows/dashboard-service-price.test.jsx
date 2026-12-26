import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import ServiceModal from '../../src/pages/dashboard/components/ServiceModal.jsx';
import { useDashboardServiceMutations } from '../../src/pages/dashboard/hooks/useDashboardServiceMutations.js';
import { insertService, updateServiceById } from '../../src/pages/dashboard/api/dashboardServicesApi.js';

vi.mock('../../src/pages/dashboard/api/dashboardServicesApi.js', () => ({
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
    getActionScope: () => () => true,
    refreshSavedAction: vi.fn(),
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
    ['valor obrigatório', { price: '' }, 'dashboard.service_price_invalid'],
    ['valor negativo', { price: '-1' }, 'dashboard.service_price_invalid'],
    ['valor acima do teto', { price: '100000.01' }, 'dashboard.service_price_invalid'],
    ['valor acima do teto antes do arredondamento', { price: '100000.001' }, 'dashboard.service_price_invalid'],
    ['oferta de zero', { offer_price: '0' }, 'dashboard.service_offer_price_invalid'],
    ['oferta negativa', { offer_price: '-1' }, 'dashboard.service_offer_price_invalid'],
    ['oferta igual ao valor', { offer_price: '50.00' }, 'dashboard.service_offer_price_invalid'],
    ['tempo obrigatória', { duration_minutes: '' }, 'dashboard.service_duration_invalid'],
    ['tempo de zero', { duration_minutes: '0' }, 'dashboard.service_duration_invalid'],
    ['tempo abaixo de cinco', { duration_minutes: '4' }, 'dashboard.service_duration_invalid'],
    ['tempo negativa', { duration_minutes: '-1' }, 'dashboard.service_duration_invalid'],
    ['tempo fracionária', { duration_minutes: '1.5' }, 'dashboard.service_duration_invalid'],
    ['tempo acima de 1000 minutos', { duration_minutes: '1001' }, 'dashboard.service_duration_invalid'],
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

  it.each(['5', '540', '1000'])('aceita %s minuto(s) com valor zero e oferta em branco', async (duration) => {
    const config = props();
    Object.assign(config.formService, { duration_minutes: duration, price: '0' });
    const isCreate = action === 'createService';
    const save = isCreate ? insertService : updateServiceById;
    const { result } = renderHook(() => useDashboardServiceMutations(config));

    await act(async () => result.current[action]({ preventDefault: vi.fn() }));

    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0][isCreate ? 0 : 2]).toMatchObject({
      duration_minutes: Number(duration),
      price: 0,
      offer_price: null,
    });
    expect(config.refreshSavedAction).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      successKey: isCreate ? 'dashboard.business.services.service_created' : 'dashboard.business.services.service_updated',
    }));
  });

  it('usa o alerta genérico quando uma falha de salvamento menciona a oferta', async () => {
    const config = props();
    config.formService.price = '50.00';
    const isCreate = action === 'createService';
    const save = isCreate ? insertService : updateServiceById;
    save.mockRejectedValueOnce(new Error('Falha no salvamento da oferta.'));
    const { result } = renderHook(() => useDashboardServiceMutations(config));

    await act(async () => result.current[action]({ preventDefault: vi.fn() }));

    expect(save).toHaveBeenCalledTimes(1);
    expect(config.uiAlert).toHaveBeenCalledExactlyOnceWith(
      isCreate ? 'dashboard.business.services.service_create_error' : 'dashboard.business.services.service_update_error',
      'error',
    );
  });

  it('accepts the exact maximum price', async () => {
    const config = props();
    config.formService.price = '100000.00';
    const isCreate = action === 'createService';
    const save = isCreate ? insertService : updateServiceById;
    const { result } = renderHook(() => useDashboardServiceMutations(config));
    await act(async () => result.current[action]({ preventDefault: vi.fn() }));
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0][isCreate ? 0 : 2]).toMatchObject({ price: 100000 });
    expect(config.uiAlert).not.toHaveBeenCalled();
    expect(config.refreshSavedAction).toHaveBeenCalledTimes(1);
  });

  it.each(['message', 'details'])('explains the database price rejection from %s', async (field) => {
    const config = props();
    config.formService.price = '50.00';
    const save = action === 'createService' ? insertService : updateServiceById;
    save.mockRejectedValueOnce({ code: '23514', [field]: 'violates check constraint services_price_check' });
    const { result } = renderHook(() => useDashboardServiceMutations(config));
    await act(async () => result.current[action]({ preventDefault: vi.fn() }));
    expect(config.uiAlert).toHaveBeenCalledExactlyOnceWith('dashboard.service_price_invalid', 'error');
    expect(config.refreshSavedAction).not.toHaveBeenCalled();
  });

  it('explains a duration constraint rejection instead of reporting a generic save error', async () => {
    const config = props();
    config.formService.price = '50.00';
    const save = action === 'createService' ? insertService : updateServiceById;
    save.mockRejectedValueOnce({ code: '23514', message: 'violates check constraint services_duration_minutes_check' });
    const { result } = renderHook(() => useDashboardServiceMutations(config));
    await act(async () => result.current[action]({ preventDefault: vi.fn() }));
    expect(config.uiAlert).toHaveBeenCalledExactlyOnceWith('dashboard.service_duration_invalid', 'error');
  });
});

it('aciona o aviso de tempo pelo formulário ao tentar salvar minutos quebrados', async () => {
  const config = props();
  Object.assign(config.formService, { duration_minutes: '1.5', price: '50.00' });

  function ServiceForm() {
    const { createService, submittingService } = useDashboardServiceMutations(config);
    return (
      <ServiceModal
        show
        formService={config.formService}
        setFormService={config.setFormService}
        professionals={[{ id: 'p1', name: 'Profissional', status: 'active' }]}
        submittingService={submittingService}
        onSubmit={createService}
      />
    );
  }

  render(<ServiceForm />);
  fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));

  await waitFor(() => expect(config.uiAlert).toHaveBeenCalledExactlyOnceWith(
    'dashboard.service_duration_invalid',
    'error',
  ));
  expect(insertService).not.toHaveBeenCalled();
});

it('envia ao banco o valor e o tempo nos campos esperados', async () => {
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
  expect(config.refreshSavedAction).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    successKey: 'dashboard.business.services.service_created',
  }));
});
