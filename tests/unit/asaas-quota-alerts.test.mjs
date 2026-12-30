import test from 'node:test';
import assert from 'node:assert/strict';
import { buildQuotaAlert } from '../../supabase/functions/monitor-protections/quota-alerts.ts';

const item = (rule = 'asaas_pool_quota_warning', extra = {}) => ({
  rule_code: rule, opened_at: '2026-12-27T15:00:00.000Z',
  evidence: { pool: 'billing:pool:checkout', operation: 'create_checkout',
    window_kind: 'rolling_12h', reserved_units: 2310, limit_units: 3300, cost_units: 33, ...extra },
});

test('quota warning: reports reserved budget and keeps gateway usage separate', () => {
  const message = buildQuotaAlert(item());
  assert.equal(message.subject, '[Comvaga] Cota interna de criar pagamento perto do limite');
  assert.match(message.text, /atingiu 70%/);
  assert.match(message.text, /2\.310 de 3\.300 unidades/);
  assert.match(message.text, /O consumo real da conta no Asaas deve ser conferido separadamente\./);
  assert.match(message.text, /12:00:00/);
});

test('quota blocked: reports the minute budget and the attempted procedure', () => {
  const message = buildQuotaAlert(item('asaas_pool_quota_blocked', {
    pool: 'billing:pool:maintenance', operation: 'cancel_subscription', window_kind: 'minute',
    reserved_units: 72, limit_units: 80, cost_units: 12,
  }));
  assert.equal(message.subject, '[Comvaga] Cota coletiva impediu uma tentativa de cancelar assinatura');
  assert.match(message.text, /Limite atingido: por minuto/);
  assert.match(message.text, /Reserva exigida pela tentativa: 12 unidades/);
  assert.match(message.text, /antes de iniciar as chamadas ao Asaas previstas para essa etapa/);
});

test('quota blocked: distinguishes the long window', () => {
  assert.match(buildQuotaAlert(item('asaas_pool_quota_blocked')).text, /por período de 12 horas/);
});

test('quota messages use the captured evidence time when a queued signal was refreshed', () => {
  assert.match(buildQuotaAlert(item(undefined, { detected_at: '2026-12-27T16:00:00Z' })).text, /13:00:00/);
});

test('quota messages: all approved groups and procedures avoid cedilla and tilde letters', () => {
  for (const pool of ['checkout', 'reactivate', 'recover', 'maintenance', 'background']) {
    for (const operation of ['create_checkout', 'reactivate', 'recover', 'cancel_subscription', 'cancel_checkout', 'cancel_downgrade', 'background']) {
      for (const rule of ['asaas_pool_quota_warning', 'asaas_pool_quota_blocked']) {
        const result = buildQuotaAlert(item(rule, { pool: 'billing:pool:' + pool, operation }));
        assert.doesNotMatch(result.subject + result.text, /[çÇãÃõÕ~]/);
      }
    }
  }
});

test('existing central rules keep their original formatter', () => {
  assert.equal(buildQuotaAlert({ rule_code: 'billing_event_dead_letter' }), null);
  assert.equal(buildQuotaAlert({ rule_code: 'auth_email_error' }), null);
});

test('quota messages reject missing or invalid evidence instead of sending invented numbers', () => {
  for (const bad of [NaN, Infinity, -1, '2310', null, 1.5]) {
    assert.throws(() => buildQuotaAlert(item(undefined, { reserved_units: bad })), /invalid_quota_alert/);
  }
  assert.throws(() => buildQuotaAlert(item(undefined, { limit_units: 0 })), /invalid_quota_alert/);
  assert.throws(() => buildQuotaAlert(item(undefined, { pool: 'unknown' })), /invalid_quota_alert/);
  assert.throws(() => buildQuotaAlert(item(undefined, { pool: 'constructor' })), /invalid_quota_alert/);
  assert.throws(() => buildQuotaAlert(item(undefined, { window_kind: 'minute' })), /invalid_quota_alert/);
  assert.throws(() => buildQuotaAlert(item('asaas_pool_quota_blocked', { operation: 'unknown' })), /invalid_quota_alert/);
  assert.throws(() => buildQuotaAlert({ ...item(), opened_at: 'invalid' }), /invalid_quota_alert/);
});

test('quota messages exclude unrelated evidence and internal secrets', () => {
  const result = buildQuotaAlert(item(undefined, { secret: 'do-not-send', error: '<script>bad</script>' }));
  assert.doesNotMatch(result.text, /do-not-send|script/);
});
