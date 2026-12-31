import { useEffect, useLayoutEffect } from 'react';
import { act, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import FeedbackProvider from '../../src/feedback/FeedbackProvider';
import { useFeedback } from '../../src/feedback/useFeedback';
import { dismissFeedback, enqueueFeedback, getFeedbackState } from '../../src/feedback/feedbackStore';

afterEach(() => {
  act(() => {
    while (getFeedbackState().open) dismissFeedback();
  });
});

it.each([useLayoutEffect, useEffect])('shows an alert emitted during child mounting (%s)', (useMountEffect) => {
  function InitialAlert() {
    useMountEffect(() => {
      enqueueFeedback({ type: 'message', title: 'Aviso inicial', body: 'Teste', buttonText: 'OK' });
    }, []);
    return null;
  }

  render(<FeedbackProvider><InitialAlert /></FeedbackProvider>);
  expect(getFeedbackState().open).toBe(true);
  expect(screen.getByText('Aviso inicial')).toBeInTheDocument();
  expect(getFeedbackState().hasNext).toBe(false);
});

it.each([
  ['identity.saved', 'Username salvo', 'Entendi', 'success', 'light'],
  ['identity.taken', 'Username em uso', 'Entendi', 'warning', 'dark'],
  ['dashboard.billing_reactivation_success', 'Assinatura reativada', 'Entendi', 'success', 'light'],
  ['dashboard.billing_reactivation_awaiting_payment', 'Assinatura reativada', 'Entendi', 'warning', 'dark'],
  ['partnerBusinessCenter.request_pending_approval', 'Acesso solicitado', 'OK', 'success', 'light'],
  ['partnerBusinessCenter.request_recently_declined', 'Acesso solicitado', 'OK', 'warning', 'dark'],
])('renders the catalog title, button and screen for %s', (key, title, button, variant, tone) => {
  function InitialAlert() {
    const { showMessage } = useFeedback();
    useEffect(() => showMessage(key), [showMessage]);
    return null;
  }
  render(<FeedbackProvider><InitialAlert /></FeedbackProvider>);
  const dialog = screen.getByRole('dialog', { name: title });
  expect(within(dialog).getByRole('button', { name: button })).toBeVisible();
  expect(dialog.querySelector(tone === 'light' ? '.bg-white' : '.bg-dark-100')).not.toBeNull();
  expect(getFeedbackState().payload).toMatchObject({ variant, screen: tone });
});
