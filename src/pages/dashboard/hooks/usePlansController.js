import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  cancelAsaasCheckout,
  cancelAsaasPlanDowngrade,
  cancelAsaasSubscription,
  createAsaasCheckout,
  fetchBillingPlans,
  recoverAsaasSubscriptionPayment,
  reactivateAsaasSubscription,
} from '../api/dashboardBillingApi';
import { setBusinessPlan } from '../../../entities/business/businessesApi';
import { getRequestErrorKey } from '../../../shared/lib/errors/requestError';
import { useFeedback } from '../../../feedback/useFeedback';
import { ptBR } from '../../../feedback/messages/ptBR';
import {
  billingRateLimitMessage,
  getAccessDateLabel,
  getAccessEndDate,
  getCheckoutCancelErrorMessage,
  getDowngradeCancelErrorMessage,
  getPlanCancelErrorMessage,
  getPlanChangeErrorMessage,
  isPaidUpgradeApplicationPending,
  getPlanLimit,
  getPlanLimitMessage,
  isCanceledOrCancellationScheduled,
  messageBody,
  SUSPENDED_SUBSCRIPTION_STATUSES,
  isScheduledDowngradeSync,
} from '../rules/planRules';

const EMPTY_PLANS = [];

export function usePlansController({
  businessId,
  professionals = [],
  billingStatus = null,
  billingLoading = false,
  onBillingStatusChange,
  reloadBillingStatus,
}) {
  const feedback = useFeedback();
  const planRequest = useMemo(() => ({ businessId }), [businessId]);
  const [planLoad, setPlanLoad] = useState(null);
  const planResult = planLoad?.request === planRequest ? planLoad : null;
  const plans = planResult?.plans ?? EMPTY_PLANS;
  const plansLoading = Boolean(businessId && !planResult);
  const plansLoadFailed = planResult?.failed ?? false;
  const [savingPlan, setSavingPlan] = useState('');
  const [cancelingPlan, setCancelingPlan] = useState('');
  const [cancelingDowngrade, setCancelingDowngrade] = useState(false);
  const [cancelingCheckout, setCancelingCheckout] = useState(false);
  const showPlanAlert = useCallback((body, variant = 'danger') => {
    feedback.showCustom({ title: ptBR.dashboard.alert_titles.plans, body, variant, screen: 'dark', buttonText: ptBR.alerts.actions.ok });
  }, [feedback]);

  useEffect(() => {
    if (!planRequest.businessId) return;
    let active = true;
    fetchBillingPlans()
      .then((plansData) => {
        if (!active) return;
        setPlanLoad({ request: planRequest, plans: plansData, failed: false });
      })
      .catch((error) => {
        if (!active) return;
        console.error('PlansSection load error:', error);
        const requestKey = getRequestErrorKey(error);
        if (requestKey === 'alerts.request_timeout') {
          showPlanAlert(messageBody('alerts.request_timeout'));
        } else if (requestKey === 'alerts.rate_limit_exceeded') {
          showPlanAlert(messageBody('alerts.rate_limit_exceeded'));
        } else {
          showPlanAlert(messageBody('dashboard.billing_plans_load_error'));
        }
        setPlanLoad({ request: planRequest, plans: EMPTY_PLANS, failed: true });
      });
    return () => { active = false; };
  }, [planRequest, showPlanAlert]);

  const loading = plansLoading || billingLoading;
  const currentPlanCode = billingStatus?.plan_code || '';
  const canceledOrCancellationScheduled = isCanceledOrCancellationScheduled(billingStatus);
  const suspendedWithDebt = SUSPENDED_SUBSCRIPTION_STATUSES.has(String(billingStatus?.provider_status || '').toUpperCase())
    && Number(billingStatus?.due_charge_count || 0) > 0;

  useEffect(() => {
    if (!suspendedWithDebt || loading || plansLoadFailed) return;
    const providerStatus = String(billingStatus?.provider_status || '').toUpperCase();
    feedback.showMessage(providerStatus === 'EXPIRED'
      ? 'dashboard.billing_subscription_expired_with_debt'
      : 'dashboard.billing_subscription_suspended_with_debt');
  }, [billingStatus?.provider_status, feedback, loading, plansLoadFailed, suspendedWithDebt]);
  const planChangeScheduled = Boolean(billingStatus?.plan_change_scheduled);
  const pendingPlanDate = billingStatus?.pending_plan_effective_label || '';
  const activeCheckoutPlanCode = billingStatus?.active_checkout_plan_code || '';
  const activeCheckoutStatus = String(billingStatus?.active_checkout_status || '').toLowerCase();
  const activeCheckoutUrl = billingStatus?.active_checkout_url || '';
  const hasActiveCheckout = Boolean(billingStatus?.has_active_checkout && activeCheckoutPlanCode);
  const canCancelCheckout = hasActiveCheckout && billingStatus?.can_cancel_checkout === true;
  const billingActionPending = Boolean(billingStatus?.billing_action_pending);
  const canRequestInvoice = billingStatus?.can_request_subscription_invoice === true;
  const providerSyncPending = Boolean(billingStatus?.provider_sync_pending);
  const providerSyncFailed = String(billingStatus?.provider_sync_status || '').toLowerCase() === 'failed';
  const replaceableScheduledDowngrade = isScheduledDowngradeSync(billingStatus);
  const accessEndDate = getAccessEndDate(billingStatus);
  const accessDateLabel = getAccessDateLabel(billingStatus);
  const selectedPlan = useMemo(
    () => plans.find((plan) => plan.code === currentPlanCode) || null,
    [currentPlanCode, plans]
  );
  const billableProfessionalsCount = useMemo(
    () => professionals.filter((item) => ['active', 'pending'].includes(String(item?.status || '').toLowerCase())).length,
    [professionals]
  );

  const handleSelectPlan = async (planCode) => {
    const recoveringCurrentInvoice = planCode === currentPlanCode && canRequestInvoice;
    if (!businessId || savingPlan || cancelingCheckout || (billingActionPending && !recoveringCurrentInvoice)) return;
    const targetPlan = plans.find((plan) => plan.code === planCode);
    const replacingDowngrade = replaceableScheduledDowngrade
      && selectedPlan
      && targetPlan
      && planCode !== billingStatus?.pending_plan_code
      && Number(targetPlan.sort_order) < Number(selectedPlan.sort_order);
    if (providerSyncPending && !replacingDowngrade && !recoveringCurrentInvoice) {
      showPlanAlert(messageBody('dashboard.billing_provider_sync_in_progress'), 'warning');
      return;
    }
    const targetLimit = getPlanLimit(targetPlan, billingStatus);
    if (targetLimit != null && billableProfessionalsCount > targetLimit
      && !(planCode === currentPlanCode && canRequestInvoice)) {
      showPlanAlert(targetPlan?.code === 'premium'
        ? messageBody('dashboard.professional_capacity_review_required')
        : getPlanLimitMessage(targetPlan, billableProfessionalsCount, billingStatus), 'warning');
      return;
    }

    const currentStatus = String(billingStatus?.status || '').toLowerCase();
    const providerStatus = String(billingStatus?.provider_status || '').toUpperCase();
    const freeAccessOpen = currentStatus === 'trialing';
    const recoverExistingSubscription = canRequestInvoice;
    const resumeCheckout = hasActiveCheckout && activeCheckoutPlanCode === planCode;

    setSavingPlan(planCode);
    try {
      if (planCode === currentPlanCode && recoverExistingSubscription) {
        const recovery = await recoverAsaasSubscriptionPayment(businessId);
        window.location.assign(recovery.invoice_url);
      } else if (freeAccessOpen && !resumeCheckout) {
        const result = await setBusinessPlan(businessId, planCode);
        if (result) {
          onBillingStatusChange?.(result);
        }
      } else if (planCode === currentPlanCode && providerStatus === 'INACTIVE' && !resumeCheckout) {
        const result = await reactivateAsaasSubscription(businessId);
        onBillingStatusChange?.(result.billing_status);
        if (result.invoice_url) {
          window.location.assign(result.invoice_url);
        } else if (result.action === 'awaiting_payment') {
          showPlanAlert(messageBody('dashboard.billing_reactivation_awaiting_payment'), 'warning');
        } else {
          showPlanAlert(messageBody('dashboard.billing_reactivation_success'), 'success');
        }
      } else {
        const checkout = await createAsaasCheckout(businessId, planCode);
        if (checkout?.billing_status) {
          onBillingStatusChange?.(checkout.billing_status);
        }
        if (checkout?.checkout_url) {
          window.location.assign(checkout.checkout_url);
        }
      }
    } catch (err) {
      console.error('Billing plan action failed:', err);
      let refreshedStatus = err?.payload?.billing_status;
      if (refreshedStatus) {
        onBillingStatusChange?.(refreshedStatus);
      } else {
        try { refreshedStatus = await reloadBillingStatus?.(); } catch (refreshError) {
          console.error('billing status refresh failed:', refreshError);
        }
      }
      const requestKey = getRequestErrorKey(err);
      if (isPaidUpgradeApplicationPending(err)) {
        if (!refreshedStatus?.paid_upgrade_pending_id) {
          feedback.showMessage('dashboard.billing_paid_upgrade_pending');
        }
      } else if (requestKey === 'alerts.request_timeout') {
        showPlanAlert(freeAccessOpen ? messageBody('dashboard.billing_plan_change_error') : messageBody('dashboard.billing_checkout_timeout'));
      } else if (requestKey === 'alerts.rate_limit_exceeded') {
        showPlanAlert(billingRateLimitMessage(err), 'warning');
      } else {
        showPlanAlert(getPlanChangeErrorMessage(err));
      }
    } finally {
      setSavingPlan('');
    }
  };

  const handleCancelPlan = async (planCode) => {
    if (!businessId || savingPlan || cancelingPlan || cancelingCheckout || billingActionPending) return;
    if (hasActiveCheckout || providerSyncPending) {
      showPlanAlert(hasActiveCheckout ? messageBody('dashboard.billing_checkout_in_progress') : messageBody('dashboard.billing_provider_sync_in_progress'), 'warning');
      return;
    }
    const confirmed = await feedback.confirm('dashboard.billing_cancel_confirm');
    if (!confirmed) return;

    setCancelingPlan(planCode);
    try {
      const result = await cancelAsaasSubscription(businessId);
      if (result?.billing_status) {
        onBillingStatusChange?.(result.billing_status);
      } else {
        await reloadBillingStatus?.();
      }
    } catch (err) {
      console.error('cancelAsaasSubscription error:', err);
      try { await reloadBillingStatus?.(); } catch (refreshError) {
        console.error('cancel billing status refresh failed:', refreshError);
      }
      const requestKey = getRequestErrorKey(err);
      if (requestKey === 'alerts.request_timeout') {
        showPlanAlert(messageBody('dashboard.billing_cancel_timeout'));
      } else if (requestKey === 'alerts.rate_limit_exceeded') {
        showPlanAlert(billingRateLimitMessage(err), 'warning');
      } else {
        showPlanAlert(getPlanCancelErrorMessage(err));
      }
    } finally {
      setCancelingPlan('');
    }
  };

  const handleCancelDowngrade = async () => {
    if (!businessId || savingPlan || cancelingPlan || cancelingDowngrade || cancelingCheckout) return;
    const confirmed = await feedback.confirm('dashboard.billing_cancel_downgrade_confirm');
    if (!confirmed) return;

    setCancelingDowngrade(true);
    try {
      const result = await cancelAsaasPlanDowngrade(businessId);
      if (result?.billing_status) {
        onBillingStatusChange?.(result.billing_status);
      } else {
        await reloadBillingStatus?.();
      }
    } catch (err) {
      console.error('cancelAsaasPlanDowngrade error:', err);
      const requestKey = getRequestErrorKey(err);
      if (requestKey === 'alerts.request_timeout') {
        showPlanAlert(messageBody('dashboard.billing_cancel_timeout'));
      } else if (requestKey === 'alerts.rate_limit_exceeded') {
        showPlanAlert(billingRateLimitMessage(err), 'warning');
      } else {
        showPlanAlert(getDowngradeCancelErrorMessage(err));
      }
    } finally {
      setCancelingDowngrade(false);
    }
  };


  const handleCancelCheckout = async () => {
    if (!businessId || !canCancelCheckout || savingPlan || cancelingPlan || cancelingDowngrade || cancelingCheckout) return;
    const confirmed = await feedback.confirm('dashboard.billing_cancel_checkout_confirm');
    if (!confirmed) return;

    setCancelingCheckout(true);
    try {
      const result = await cancelAsaasCheckout(businessId);
      if (result?.billing_status) {
        onBillingStatusChange?.(result.billing_status);
      } else {
        await reloadBillingStatus?.();
      }
    } catch (err) {
      console.error('cancelAsaasCheckout error:', err);
      const requestKey = getRequestErrorKey(err);
      if (requestKey === 'alerts.request_timeout') {
        showPlanAlert(messageBody('dashboard.billing_cancel_timeout'));
      } else if (requestKey === 'alerts.rate_limit_exceeded') {
        showPlanAlert(billingRateLimitMessage(err), 'warning');
      } else {
        showPlanAlert(getCheckoutCancelErrorMessage(err));
      }
      const errorText = `${err?.code || ''} ${err?.message || ''} ${err?.details || ''}`.toLowerCase();
      if (['checkout_creation_in_progress', 'payment_already_confirmed', 'checkout_not_found']
        .some((code) => errorText.includes(code))) {
        await reloadBillingStatus?.();
      }
    } finally {
      setCancelingCheckout(false);
    }
  };
  return {
    plans, loading, currentPlanCode, canceledOrCancellationScheduled, suspendedWithDebt,
    planChangeScheduled, pendingPlanDate, activeCheckoutPlanCode, activeCheckoutStatus,
    activeCheckoutUrl, hasActiveCheckout, canCancelCheckout, billingActionPending,
    canRequestInvoice, providerSyncPending, providerSyncFailed, replaceableScheduledDowngrade,
    accessEndDate, accessDateLabel, selectedPlan, billableProfessionalsCount,
    savingPlan, cancelingPlan, cancelingDowngrade, cancelingCheckout,
    handleSelectPlan, handleCancelPlan, handleCancelDowngrade, handleCancelCheckout,
  };
}
