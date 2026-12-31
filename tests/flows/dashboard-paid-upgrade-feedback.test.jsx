import { useState } from 'react';
import { useFeedback } from '../../src/feedback/useFeedback';
import { usePlansController } from '../../src/pages/dashboard/hooks/usePlansController';
import { getFeedbackState, dismissFeedback } from '../../src/feedback/feedbackStore';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ptBR } from '../../src/feedback/messages/ptBR';
import { createAsaasCheckout, fetchBillingPlans, fetchBusinessBillingStatus, reactivateAsaasSubscription } from '../../src/pages/dashboard/api/dashboardBillingApi';
import { useBillingCheckoutFeedback, useDashboardBillingStatus } from '../../src/pages/dashboard/hooks/useDashboardBillingStatus';

vi.mock('../../src/entities/business/businessesApi', () => ({ setBusinessPlan: vi.fn() }));

vi.mock('../../src/pages/dashboard/api/dashboardBillingApi', () => ({
  fetchBusinessBillingStatus: vi.fn(),
  fetchBillingPlans: vi.fn(),
  createAsaasCheckout: vi.fn(),
  cancelAsaasCheckout: vi.fn(),
  cancelAsaasPlanDowngrade: vi.fn(),
  cancelAsaasSubscription: vi.fn(),
  recoverAsaasSubscriptionPayment: vi.fn(),
  reactivateAsaasSubscription: vi.fn(),
}));

const paidMessage = 'dashboard.billing_paid_upgrade_pending';
const checkoutMessage = 'dashboard.billing_checkout_success';
const path = { pathname: '/dashboard', search: '?tab=plans&billing=success', state: { businessId: 'business' } };

function renderFeedback(initial) {
  const feedback = { showMessage: vi.fn() };
  const navigate = vi.fn();
  const hook = renderHook((state) => useBillingCheckoutFeedback({ feedback, navigate, ...state }), {
    initialProps: { location: path, isOwner: true, loading: false, ...initial },
  });
  return { ...hook, feedback, navigate };
}

it('shows only the paid-upgrade message when a confirmed payment is already pending on checkout return', () => {
  const { feedback, navigate, rerender } = renderFeedback({ loading: true });
  expect(feedback.showMessage).not.toHaveBeenCalled();

  rerender({ location: path, isOwner: true, loading: false, paidUpgradePendingId: 'upgrade-1' });
  expect(feedback.showMessage.mock.calls).toEqual([[paidMessage]]);
  expect(navigate).toHaveBeenCalledWith({ pathname: '/dashboard', search: '?tab=plans' }, { replace: true, state: path.state });
});

it('keeps generic checkout feedback when payment is not confirmed', () => {
  const { feedback } = renderFeedback({});
  expect(feedback.showMessage.mock.calls).toEqual([[checkoutMessage]]);
});

it('shows pending paid upgrades on a later visit and avoids duplicating the same alert after refresh', () => {
  const state = { location: { ...path, search: '?tab=plans' }, isOwner: true, loading: false };
  const { feedback, rerender } = renderFeedback(state);
  expect(feedback.showMessage).not.toHaveBeenCalled();
  rerender({ ...state, paidUpgradePendingId: 'upgrade-1' });
  rerender({ ...state, loading: true, paidUpgradePendingId: 'upgrade-1' });
  rerender({ ...state, paidUpgradePendingId: 'upgrade-1' });
  rerender({ ...state, paidUpgradePendingId: 'upgrade-2' });
  expect(feedback.showMessage.mock.calls).toEqual([[paidMessage], [paidMessage]]);
});

it('keeps paid upgrade feedback scoped to the owner and uses the approved message', () => {
  const { feedback } = renderFeedback({ location: { ...path, search: '' }, isOwner: false, paidUpgradePendingId: 'upgrade-1' });
  expect(feedback.showMessage).not.toHaveBeenCalled();

  expect(ptBR.dashboard.billing_paid_upgrade_pending).toMatchObject({
    title: 'Upgrade em andamento',
    body: 'O Asaas confirmou o pagamento do upgrade. Estamos verificando a troca de plano. Aguarde até o novo plano aparecer no painel antes de tentar pagar pelo mesmo upgrade outra vez.',
  });
});

it('checks the paid upgrade status until the new plan appears', async () => {
  vi.useFakeTimers();
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  fetchBusinessBillingStatus
    .mockResolvedValueOnce({ status: 'active', plan_code: 'professional', paid_upgrade_pending_id: 'upgrade-1' })
    .mockResolvedValueOnce({ status: 'active', plan_code: 'premium', paid_upgrade_pending_id: null });
  try {
    const { result } = renderHook(() => useDashboardBillingStatus({ business: { id: 'business' }, isOwner: true }));
    await act(async () => {});
    expect(result.current.billingStatus.plan_code).toBe('professional');
    await act(async () => vi.advanceTimersByTimeAsync(15_000));
    expect(result.current.billingStatus.plan_code).toBe('premium');
    await act(async () => vi.advanceTimersByTimeAsync(30_000));
    expect(fetchBusinessBillingStatus).toHaveBeenCalledTimes(2);
  } finally {
    visibility.mockRestore();
    vi.useRealTimers();
  }
});

afterEach(() => {
  act(() => {
    while (getFeedbackState().open) dismissFeedback();
  });
});

it.each(['message', 'code', 'details'])('uses the existing informational alert for a pending paid upgrade in %s', async (field) => {
  const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
  fetchBillingPlans.mockResolvedValue([
    { code: 'professional', sort_order: 2, max_professionals: 3 },
    { code: 'premium', sort_order: 3, max_professionals: null },
  ]);
  createAsaasCheckout.mockRejectedValue({ [field]: 'paid_upgrade_application_pending' });
  const reloadBillingStatus = vi.fn().mockResolvedValue(null);
  try {
    const { result } = renderHook(() => usePlansController({
      businessId: 'business',
      billingStatus: { status: 'active', plan_code: 'professional', payment_method_status: 'valid' },
      reloadBillingStatus,
    }));
    await waitFor(() => expect(result.current.loading).toBe(false));
    await act(async () => result.current.handleSelectPlan('premium'));
    expect(reloadBillingStatus).toHaveBeenCalledTimes(1);
    expect(getFeedbackState().payload).toMatchObject(ptBR.dashboard.billing_paid_upgrade_pending);
    expect(getFeedbackState().payload.variant).toBe('info');
    expect(getFeedbackState().hasNext).toBe(false);
    expect(result.current.savingPlan).toBe('');
  } finally {
    errorLog.mockRestore();
  }
});

it('opens one informational alert when the status refresh also reports the pending upgrade', async () => {
  const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
  fetchBillingPlans.mockResolvedValue([{ code: 'premium', sort_order: 3 }]);
  createAsaasCheckout.mockRejectedValue(new Error('paid_upgrade_application_pending'));
  try {
    const { result } = renderHook(() => {
      const [billingStatus, setBillingStatus] = useState({ status: 'active', plan_code: 'professional' });
      const feedback = useFeedback();
      useBillingCheckoutFeedback({
        feedback, location: { ...path, search: '' }, navigate: () => {},
        isOwner: true, loading: false, paidUpgradePendingId: billingStatus.paid_upgrade_pending_id,
      });
      return usePlansController({
        businessId: 'business', billingStatus,
        reloadBillingStatus: async () => {
          const status = { ...billingStatus, paid_upgrade_pending_id: 'upgrade-1' };
          setBillingStatus(status);
          return status;
        },
      });
    });
    await waitFor(() => expect(result.current.loading).toBe(false));
    await act(async () => result.current.handleSelectPlan('premium'));
    expect(getFeedbackState().payload).toMatchObject(ptBR.dashboard.billing_paid_upgrade_pending);
    act(() => dismissFeedback());
    expect(getFeedbackState().open).toBe(false);
  } finally {
    errorLog.mockRestore();
  }
});

it.each([
  ['reactivated', 'billing_reactivation_success', 'success', 'light'],
  ['awaiting_payment', 'billing_reactivation_awaiting_payment', 'warning', 'dark'],
])('uses the complete catalog notice after reactivation (%s)', async (action, key, variant, screen) => {
  fetchBillingPlans.mockResolvedValue([{ code: 'professional', sort_order: 2, max_professionals: 3 }]);
  const billing_status = { status: 'active', plan_code: 'professional', provider_status: 'ACTIVE' };
  reactivateAsaasSubscription.mockResolvedValue({ action, billing_status });
  const onBillingStatusChange = vi.fn();
  const { result } = renderHook(() => usePlansController({
    businessId: 'business',
    billingStatus: { status: 'active', plan_code: 'professional', provider_status: 'INACTIVE' },
    onBillingStatusChange,
  }));
  await waitFor(() => expect(result.current.loading).toBe(false));
  await act(async () => result.current.handleSelectPlan('professional'));
  expect(reactivateAsaasSubscription).toHaveBeenCalledWith('business');
  expect(onBillingStatusChange).toHaveBeenCalledWith(billing_status);
  expect(getFeedbackState().payload).toMatchObject(ptBR.dashboard[key]);
  expect(getFeedbackState().payload).toMatchObject({ variant, screen });
  expect(getFeedbackState().hasNext).toBe(false);
});

it('uses the catalog warning rather than a locally forced error when loading plans is rate limited', async () => {
  const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
  fetchBillingPlans.mockRejectedValueOnce({ code: 'RATE_LIMIT_EXCEEDED' });
  try {
    const { result } = renderHook(() => usePlansController({ businessId: 'business' }));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(getFeedbackState().payload).toMatchObject(ptBR.alerts.rate_limit_exceeded);
    expect(getFeedbackState().payload.variant).toBe('warning');
  } finally {
    errorLog.mockRestore();
  }
});

it.each([
  [undefined, 'Houve muitas tentativas. Aguarde antes de tentar novamente.'],
  [30, ptBR.alerts.rate_limit_exceeded.body],
  [90, 'Muitas tentativas. Tente novamente em cerca de 2 minutos.'],
  [3600, 'Muitas tentativas. Tente novamente em cerca de 1 hora.'],
  [3660, 'Muitas tentativas. Tente novamente em cerca de 1 hora e 1 minuto.'],
  [7320, 'Muitas tentativas. Tente novamente em cerca de 2 horas e 2 minutos.'],
])('keeps the rate-limit text and catalog severity for retry_after_seconds=%s', async (retry_after_seconds, body) => {
  const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
  fetchBillingPlans.mockResolvedValue([{ code: 'premium', sort_order: 3 }]);
  createAsaasCheckout.mockRejectedValueOnce({ code: 'RATE_LIMIT_EXCEEDED', payload: { retry_after_seconds } });
  try {
    const { result } = renderHook(() => usePlansController({
      businessId: 'business', billingStatus: { status: 'active', plan_code: 'professional' },
    }));
    await waitFor(() => expect(result.current.loading).toBe(false));
    await act(async () => result.current.handleSelectPlan('premium'));
    expect(getFeedbackState().payload).toMatchObject({ ...ptBR.alerts.rate_limit_exceeded, body, variant: 'warning' });
  } finally {
    errorLog.mockRestore();
  }
});

it.each([[1, 'profissional ativo'], [3, 'profissionais ativos']])('interpolates the plan capacity through the catalog (%s)', async (limit, label) => {
  fetchBillingPlans.mockResolvedValue([{ code: 'essential', sort_order: 1, max_professionals: limit }]);
  const { result } = renderHook(() => usePlansController({
    businessId: 'business',
    billingStatus: { status: 'active', plan_code: 'professional' },
    professionals: Array.from({ length: limit + 1 }, () => ({ status: 'active' })),
  }));
  await waitFor(() => expect(result.current.loading).toBe(false));
  await act(async () => result.current.handleSelectPlan('essential'));
  expect(getFeedbackState().payload).toMatchObject({
    ...ptBR.dashboard.plan_professional_limit_current,
    body: `Este plano permite até ${limit} ${label}. Você tem ${limit + 1}.`,
  });
});
