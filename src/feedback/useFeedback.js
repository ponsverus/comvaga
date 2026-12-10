import { useCallback, useMemo, useSyncExternalStore } from 'react';

import { ptBR } from './messages/ptBR.js';
import { limitFieldText } from '../utils/fieldLimits.js';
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
      title: 'Aviso',
      body: `Mensagem inexistente: ${key}`,
      variant: 'danger',
      screen: 'dark',
      buttonText: 'OK',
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
  const showMessage = useCallback((key, params) => {
    const payload = buildPayloadFromKey(key, params);

    enqueueFeedback({ ...payload, type: 'message' });
  }, []);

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
        confirmText: payload.confirmText || payload.buttonText || 'OK',
        cancelText: payload.cancelText || 'Cancelar',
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
        confirmText: payload.confirmText || payload.buttonText || 'OK',
        cancelText: payload.cancelText || 'Cancelar',
        __resolve: resolve,
      });
    });
  }, []);

  const showCustom = useCallback((payload) => {
    enqueueFeedback({ ...payload, type: payload?.type || 'message' });
  }, []);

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
    () => ({ showMessage, limitTextWithNotice, confirm, confirmCustom, prompt, showCustom, close, next, previous }),
    [showMessage, limitTextWithNotice, confirm, confirmCustom, prompt, showCustom, close, next, previous]
  );
}
