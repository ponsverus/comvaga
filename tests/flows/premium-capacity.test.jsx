import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { usePlansController } from '../../src/pages/dashboard/hooks/usePlansController';
import { getCapacityLabel, getPlanLimit, getPlanPrice } from '../../src/pages/dashboard/rules/planRules';
import { createAsaasCheckout, fetchBillingPlans } from '../../src/pages/dashboard/api/dashboardBillingApi';
import { dismissFeedback, getFeedbackState } from '../../src/feedback/feedbackStore';
import { ptBR } from '../../src/feedback/messages/ptBR';

vi.mock('../../src/entities/business/businessesApi', () => ({ setBusinessPlan: vi.fn() }));
vi.mock('../../src/pages/dashboard/api/dashboardBillingApi', () => ({
  fetchBillingPlans: vi.fn(), createAsaasCheckout: vi.fn(), cancelAsaasCheckout: vi.fn(),
  cancelAsaasPlanDowngrade: vi.fn(), cancelAsaasSubscription: vi.fn(),
  recoverAsaasSubscriptionPayment: vi.fn(), reactivateAsaasSubscription: vi.fn(),
}));

const premium = { code: 'premium', max_professionals: 30, sort_order: 30 };

afterEach(() => {
  act(() => { while (getFeedbackState().open) dismissFeedback(); });
  vi.clearAllMocks();
});

it('keeps commercial wording separate from the enforced business capacity', () => {
  const status = { plan_code: 'premium', max_professionals: 35 };
  expect(getCapacityLabel(premium)).toBe('Profissionais ilimitados');
  expect(getPlanLimit(premium)).toBe(30);
  expect(getPlanLimit(premium, status)).toBe(35);
  expect(getPlanLimit({ code: 'professional', max_professionals: 3 }, status)).toBe(3);
});

it('shows the existing contract price while new subscriptions use the current catalog', () => {
  const plan = { ...premium, price_cents: 14999 };
  const contract = { plan_code: 'premium', provider_subscription_id: 'existing', provider_status: 'ACTIVE', current_period_price_cents: 12999 };
  expect(getPlanPrice(plan, contract)).toBe(12999);
  expect(getPlanPrice(plan, { ...contract, provider_status: 'INACTIVE' })).toBe(12999);
  expect(getPlanPrice(plan, { ...contract, provider_status: 'DELETED' })).toBe(14999);
  expect(getPlanPrice(plan, { ...contract, provider_status: 'EXPIRED' })).toBe(14999);
  expect(getPlanPrice(plan, { ...contract, provider_subscription_id: null })).toBe(14999);
  expect(getPlanPrice(plan, { ...contract, current_period_price_cents: null })).toBe(14999);
  expect(getPlanPrice(plan, { ...contract, plan_code: 'professional' })).toBe(14999);
  expect(getPlanPrice(plan, null)).toBe(14999);
});

it('allows checkout for an individually authorized Premium team', async () => {
  fetchBillingPlans.mockResolvedValue([premium]);
  createAsaasCheckout.mockResolvedValue({});
  const { result } = renderHook(() => usePlansController({
    businessId: 'business', professionals: Array.from({ length: 35 }, () => ({ status: 'active' })),
    billingStatus: { plan_code: 'premium', max_professionals: 35, status: 'blocked', payment_method_status: 'missing' },
  }));
  await waitFor(() => expect(result.current.loading).toBe(false));
  await act(async () => result.current.handleSelectPlan('premium'));
  expect(createAsaasCheckout).toHaveBeenCalledWith('business', 'premium');
  expect(getFeedbackState().open).toBe(false);
});

it('asks for capacity review instead of telling a Premium owner to remove professionals', async () => {
  fetchBillingPlans.mockResolvedValue([premium]);
  const { result } = renderHook(() => usePlansController({
    businessId: 'business', professionals: Array.from({ length: 36 }, () => ({ status: 'active' })),
    billingStatus: { plan_code: 'premium', max_professionals: 35, status: 'blocked', payment_method_status: 'missing' },
  }));
  await waitFor(() => expect(result.current.loading).toBe(false));
  await act(async () => result.current.handleSelectPlan('premium'));
  expect(createAsaasCheckout).not.toHaveBeenCalled();
  expect(getFeedbackState().payload).toMatchObject({ body: ptBR.dashboard.professional_capacity_review_required.body, variant: 'warning' });
});

it('keeps pending and inactive links out of the billable team count', async () => {
  fetchBillingPlans.mockResolvedValue([premium]);
  createAsaasCheckout.mockResolvedValue({});
  const { result } = renderHook(() => usePlansController({
    businessId: 'business', professionals: [{ status: 'active' }, ...Array(45).fill({ status: 'pending' }), { status: 'inactive' }],
    billingStatus: { plan_code: 'premium', max_professionals: 1, status: 'blocked', payment_method_status: 'missing' },
  }));
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(result.current.billableProfessionalsCount).toBe(1);
  await act(async () => result.current.handleSelectPlan('premium'));
  expect(createAsaasCheckout).toHaveBeenCalledWith('business', 'premium');
});
