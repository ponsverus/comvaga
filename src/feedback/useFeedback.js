import { useCallback, useMemo, useSyncExternalStore } from 'react';

import { ptBR } from './messages/ptBR.js';
import { limitFieldText } from '../shared/lib/fieldLimits.js';
import {
  dismissFeedback,
  enqueueFeedback,
  navigateFeedback,
  getFeedbackState,
  subscribeFeedback,
} from './feedbackStore';

function getByPath(obj, path) {
  const parts = String(path || '').split('.');
  let cur = obj;
  for (const p of parts) {
    if (!cur || typeof cur !== 'object') return null;
    cur = cur[p];
  }
  return cur || null;
}

function interpolate(str, params) {
  return String(str || '').replace(/\{(\w+)\}/g, (_, k) => {
    const v = params?.[k];
    return (v === undefined || v === null) ? '' : String(v);
  });
}

function buildPayloadFromKey(key, params) {
  const base = getByPath(ptBR, key);
  if (!base) {
    return {
      ...ptBR.alerts.missing_message,
      body: interpolate(ptBR.alerts.missing_message.body, { key }),
      buttonText: ptBR.alerts.actions.ok,
    };
  }

  return {
    ...base,
    title: interpolate(base.title, params),
    body: interpolate(base.body, params),
  };
}

export function useFeedbackState() {
  return useSyncExternalStore(subscribeFeedback, getFeedbackState, getFeedbackState);
}

export function useFeedback() {
  const showMessage = useCallback((key, params, options) => {
    const payload = buildPayloadFromKey(key, params);

    enqueueFeedback({ ...payload, ...options, type: 'message' });
  }, []);

  const refreshAfterAction = useCallback(async ({
    successKey, errorKey, refreshSuccessKey, refreshFailureKey, refresh, isCurrent, presentation, params, successParams,
  }) => {
    if (!isCurrent()) return;
    const sequence = Symbol(successKey);
    const getParams = typeof params === 'function' ? params : () => params;
    showMessage(successKey, successParams ?? getParams(), { sequence, presentation });

    const run = async () => {
      if (!isCurrent()) return null;
      try {
        return await refresh();
      } catch (error) {
        if (isCurrent()) console.warn('Refresh after successful action failed:', error);
        return false;
      }
    };
    const result = await run();
    if (result === true || result === null || !isCurrent()) return;

    showMessage(result === false ? errorKey : 'alerts.refresh_unconfirmed', getParams(), {
      sequence,
      presentation,
      retry: {
        run,
        isCurrent,
        success: buildPayloadFromKey(refreshSuccessKey, getParams()),
        failure: refreshFailureKey ? () => buildPayloadFromKey(refreshFailureKey, getParams()) : undefined,
      },
    });
  }, [showMessage]);

  const limitTextWithNotice = useCallback((text, limit) => {
    const value = limitFieldText(text, limit);
    if (value !== text) showMessage('alerts.text_truncated', { limit });
    return value;
  }, [showMessage]);

  const confirm = useCallback((key, { params, variant } = {}) => {
    const payload = buildPayloadFromKey(key, params);

    return new Promise((resolve) => {
      enqueueFeedback({
        ...payload,
        type: 'confirm',
        variant: variant || payload.variant || 'warning',
        confirmText: payload.confirmText || payload.buttonText || ptBR.alerts.actions.ok,
        cancelText: payload.cancelText || ptBR.alerts.actions.cancel,
        __resolve: resolve,
      });
    });
  }, []);

  const prompt = useCallback((key, { params, variant, placeholder = '', initialValue = '' } = {}) => {
    const payload = buildPayloadFromKey(key, params);

    return new Promise((resolve) => {
      enqueueFeedback({
        ...payload,
        type: 'prompt',
        variant: variant || payload.variant || 'warning',
        placeholder: payload.placeholder || placeholder,
        initialValue: payload.initialValue ?? initialValue,
        confirmText: payload.confirmText || payload.buttonText || ptBR.alerts.actions.ok,
        cancelText: payload.cancelText || ptBR.alerts.actions.cancel,
        __resolve: resolve,
      });
    });
  }, []);

  const showCustom = useCallback((payload) => {
    enqueueFeedback({ ...payload, type: payload?.type || 'message' });
  }, []);

  const showSectionFailure = useCallback((message, {
    retry, sequence = Symbol(), presentation, useDefaultFailureMessage = true,
  }) => {
    const { successTitle, ...alert } = message;
    showCustom({
      ...alert,
      sequence,
      presentation,
      retry: {
        failure: useDefaultFailureMessage ? () => ptBR.alerts.section_refresh_failed : undefined,
        ...retry,
        success: successTitle ? { ...ptBR.alerts.section_refresh_succeeded, title: successTitle } : undefined,
      },
    });
  }, [showCustom]);

  const confirmCustom = useCallback((payload) => new Promise((resolve) => {
    enqueueFeedback({
      ...payload,
      type: 'confirm',
      __resolve: resolve,
    });
  }), []);

  const next = useCallback(() => navigateFeedback('next'), []);
  const previous = useCallback(() => navigateFeedback('previous'), []);

  const close = useCallback((result) => {
    dismissFeedback(result);
  }, []);

  return useMemo(
    () => ({ showMessage, refreshAfterAction, limitTextWithNotice, confirm, confirmCustom, prompt, showCustom, showSectionFailure, close, next, previous }),
    [showMessage, refreshAfterAction, limitTextWithNotice, confirm, confirmCustom, prompt, showCustom, showSectionFailure, close, next, previous]
  );
}
