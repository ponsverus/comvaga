import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchBusinessBillingStatus } from '../api/dashboardBillingApi';
import { isScheduledDowngradeSync } from '../rules/planRules';

const CHECKOUT_MESSAGE_KEYS = {
  success: 'dashboard.billing_checkout_success',
  cancel: 'dashboard.billing_checkout_cancel',
  expired: 'dashboard.billing_checkout_expired',
};

export function useBillingCheckoutFeedback({ feedback, location, navigate, isOwner, loading, paidUpgradePendingId }) {
  const shownPaidUpgrades = useRef(new Set());
  const { pathname, search, state } = location;

  useEffect(() => {
    const params = new URLSearchParams(search);
    const result = String(params.get('billing') || '').toLowerCase();
    const checkoutMessage = Object.hasOwn(CHECKOUT_MESSAGE_KEYS, result) ? CHECKOUT_MESSAGE_KEYS[result] : null;
    if (result === 'success' && loading) return;

    const paidUpgrade = isOwner && paidUpgradePendingId;
    if (paidUpgrade && (!checkoutMessage || result === 'success') && !shownPaidUpgrades.current.has(paidUpgrade)) {
      shownPaidUpgrades.current.add(paidUpgrade);
      feedback.showMessage('dashboard.billing_paid_upgrade_pending');
    }

    if (!checkoutMessage) return;
    if (result !== 'success' || !paidUpgrade) feedback.showMessage(checkoutMessage);
    params.delete('billing');
    const nextSearch = params.toString();
    navigate({ pathname, search: nextSearch ? `?${nextSearch}` : '' }, { replace: true, state });
  }, [feedback, isOwner, loading, navigate, paidUpgradePendingId, pathname, search, state]);
}

function needsCheckoutConfirmation(status) {
  if (status?.paid_upgrade_pending_id) return true;
  const checkoutStatus = String(status?.active_checkout_status || '').toLowerCase();
  return !!status?.has_active_checkout
    && ['creating', 'unknown', 'active'].includes(checkoutStatus)
    && !(checkoutStatus === 'active' && status.active_checkout_url);
}

export function useDashboardBillingStatus({ business, isOwner }) {
  const businessId = business?.id;
  const billingBusinessId = isOwner ? businessId || null : null;
  const [previousBillingBusinessId, setPreviousBillingBusinessId] = useState(billingBusinessId);
  const [billingStatus, setBillingStatus] = useState(null);
  const [billingLoading, setBillingLoading] = useState(Boolean(billingBusinessId));
  const [billingStatusLoadError, setBillingStatusLoadError] = useState(false);
  const checkoutConfirmationPending = needsCheckoutConfirmation(billingStatus);

  if (previousBillingBusinessId !== billingBusinessId) {
    setPreviousBillingBusinessId(billingBusinessId);
    setBillingStatus(null);
    setBillingStatusLoadError(false);
    setBillingLoading(Boolean(billingBusinessId));
  }

  useEffect(() => {
    if (!billingBusinessId) return;
    let active = true;
    fetchBusinessBillingStatus(billingBusinessId)
      .then((status) => {
        if (active) {
          setBillingStatus(status);
          setBillingStatusLoadError(false);
        }
      })
      .catch(() => {
        if (active) {
          setBillingStatus(null);
          setBillingStatusLoadError(true);
        }
      })
      .finally(() => {
        if (active) setBillingLoading(false);
      });
    return () => { active = false; };
  }, [billingBusinessId]);

  const reloadBillingStatus = useCallback(async () => {
    if (!billingBusinessId) {
      setBillingStatus(null);
      setBillingStatusLoadError(false);
      setBillingLoading(false);
      return null;
    }

    setBillingStatusLoadError(false);
    setBillingLoading(true);
    try {
      const status = await fetchBusinessBillingStatus(billingBusinessId);
      setBillingStatus(status);
      setBillingStatusLoadError(false);
      return status;
    } catch {
      setBillingStatus(null);
      setBillingStatusLoadError(true);
      return null;
    } finally {
      setBillingLoading(false);
    }
  }, [billingBusinessId]);

  useEffect(() => {
    if (!isOwner) return undefined;

    const refreshBillingStatus = () => {
      if (document.visibilityState === 'visible') void reloadBillingStatus();
    };

    window.addEventListener('focus', refreshBillingStatus);
    document.addEventListener('visibilitychange', refreshBillingStatus);
    return () => {
      window.removeEventListener('focus', refreshBillingStatus);
      document.removeEventListener('visibilitychange', refreshBillingStatus);
    };
  }, [reloadBillingStatus, isOwner]);

  useEffect(() => {
    if (!isOwner || !businessId || !checkoutConfirmationPending) return undefined;

    let stopped = false;
    let attempts = 0;
    let timer;
    const pollCheckoutRecovery = async () => {
      if (stopped) return;
      if (document.visibilityState !== 'visible') {
        timer = window.setTimeout(pollCheckoutRecovery, 15_000);
        return;
      }

      attempts += 1;
      try {
        const nextStatus = await fetchBusinessBillingStatus(businessId);
        if (stopped) return;
        setBillingStatus(nextStatus);
        setBillingStatusLoadError(false);
        if (!needsCheckoutConfirmation(nextStatus)) return;
      } catch {
        if (stopped) return;
      }

      if (attempts < 8) timer = window.setTimeout(pollCheckoutRecovery, 15_000);
    };
    timer = window.setTimeout(pollCheckoutRecovery, 15_000);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [checkoutConfirmationPending, billingStatus?.has_active_checkout, billingStatus?.active_checkout_status,
    billingStatus?.active_checkout_url, billingStatus?.paid_upgrade_pending_id, businessId, isOwner]);

  useEffect(() => {
    const status = String(billingStatus?.status || '').toLowerCase();
    const remaining = Number(billingStatus?.due_charge_count || 0);
    const paymentStatus = String(billingStatus?.payment_method_status || '').toLowerCase();
    const awaitingConfirmation = status === 'payment_grace'
      || (['blocked', 'past_due'].includes(status) && (remaining >= 1 || paymentStatus === 'valid'));
    if (!isOwner || !businessId || !awaitingConfirmation || billingStatus?.paid_upgrade_pending_id) return undefined;

    let stopped = false;
    let attempts = 0;
    let timer;
    const pollPaymentConfirmation = async () => {
      if (stopped || document.visibilityState !== 'visible') return;
      attempts += 1;
      try {
        const nextStatus = await fetchBusinessBillingStatus(businessId);
        if (stopped) return;
        setBillingStatus(nextStatus);
        setBillingStatusLoadError(false);
        if (nextStatus?.paid_upgrade_pending_id || String(nextStatus?.status || '').toLowerCase() !== status
          || (status !== 'payment_grace' && Number(nextStatus?.due_charge_count || 0) !== remaining)) return;
      } catch {
        if (stopped) return;
      }
      if (attempts < 8) timer = window.setTimeout(pollPaymentConfirmation, 15_000);
    };
    timer = window.setTimeout(pollPaymentConfirmation, 15_000);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [billingStatus?.status, billingStatus?.due_charge_count, billingStatus?.payment_method_status,
    billingStatus?.paid_upgrade_pending_id, businessId, isOwner]);

  useEffect(() => {
    const syncStatus = String(billingStatus?.provider_sync_status || '').toLowerCase();
    const scheduledDowngrade = isScheduledDowngradeSync(billingStatus);
    if (!isOwner
      || !billingStatus?.provider_sync_pending
      || (syncStatus === 'failed' && !scheduledDowngrade)) return undefined;

    const nextAttemptAt = Date.parse(billingStatus?.provider_sync_next_attempt_at || '');
    const waitUntilRetry = Number.isFinite(nextAttemptAt) && nextAttemptAt > Date.now()
      ? Math.min(nextAttemptAt - Date.now() + 1000, scheduledDowngrade ? 86_400_000 : 60_000)
      : 15_000;
    const pollDelay = syncStatus === 'processing' && !scheduledDowngrade ? 10_000 : waitUntilRetry;
    let timer;
    let stopped = false;

    const pollBillingStatus = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const status = await fetchBusinessBillingStatus(businessId);
        if (stopped) return;
        setBillingStatus(status);
        setBillingStatusLoadError(false);
      } catch {
        if (!stopped) timer = window.setTimeout(pollBillingStatus, 15_000);
      }
    };

    timer = window.setTimeout(pollBillingStatus, pollDelay);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [billingStatus, businessId, isOwner]);

  return {
    billingStatus,
    setBillingStatus,
    billingLoading,
    billingStatusLoadError,
    reloadBillingStatus,
  };
}
