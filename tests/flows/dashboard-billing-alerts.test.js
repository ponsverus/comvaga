import { expect, it } from 'vitest';
import { getDashboardAlerts } from '../../src/pages/dashboard/alerts/dashboardAlerts';

function billingAlert(billingStatus) {
  return getDashboardAlerts({
    isOwner: true,
    activeTab: 'plans',
    billingStatus: { payment_method_status: 'missing', ...billingStatus },
  }).find(({ id }) => id === 'billing-status');
}

it.each([[2, 'Dias'], [1, 'Dia']])('explains payment during grace without claiming a trial ended (%s)', (days, label) => {
  expect(billingAlert({ status: 'payment_grace', trial_days: 0, days_until_block: days })).toMatchObject({
    tone: 'warning',
    text: `Adicione um pagamento. Bloqueio em ${days} ${label}.`,
  });
});

it.each([5, 14, 30])('keeps the ended-trial notice for a granted trial of %s days', (trialDays) => {
  expect(billingAlert({ status: 'payment_grace', trial_days: trialDays, days_until_block: 2 })).toMatchObject({
    text: 'Teste encerrado. Adicione um pagamento. Bloqueio em 2 Dias.',
  });
});

it('uses each active subscription grant in its countdown', () => {
  expect(billingAlert({ status: 'trialing', trial_days: 30, days_until_trial_end: 20 })?.text)
    .toBe('Teste grátis ativo. Faltam 20 Dias De 30 Dias.');
  expect(billingAlert({ status: 'trialing', trial_days: 14, days_until_trial_end: 7 })?.text)
    .toBe('Teste grátis ativo. Faltam 7 Dias De 14 Dias.');
});

it.each(['failed', 'expired'])('preserves the payment failure notice when the payment method is %s', (paymentStatus) => {
  expect(billingAlert({ status: 'payment_grace', trial_days: 0, days_until_block: 2, payment_method_status: paymentStatus })?.text)
    .toBe('Falha no pagamento. Tente novamente. Bloqueio em 2 Dias.');
});

it('keeps the blocked notice after the grace window', () => {
  expect(billingAlert({ status: 'blocked', trial_days: 0, days_until_block: 0 })).toMatchObject({
    tone: 'danger',
    text: 'Agenda bloqueada. Adicione um pagamento.',
  });
});

it('keeps the dynamic access date in the scheduled cancellation notice', () => {
  expect(billingAlert({ status: 'active', cancellation_scheduled: true, access_ends_label: '31.01.2027' })?.text)
    .toBe('Cancelado. Acesso liberado até 31.01.2027');
});

it('uses a complete fallback when the scheduled cancellation date is unavailable', () => {
  expect(billingAlert({ status: 'active', cancellation_scheduled: true, access_ends_label: null })?.text)
    .toBe('Cancelado. Data de término indisponível.');
});
