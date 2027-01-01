import test from 'node:test';
import assert from 'node:assert/strict';
import { getRequestErrorKey } from '../../src/shared/lib/errors/requestError.js';
import { isRateLimitError, getErrorText } from '../../src/shared/lib/errors/errorUtils.js';

test('erros: identifica limite de pedidos', () => assert.equal(getRequestErrorKey({ code: 'RATE_LIMIT_EXCEEDED' }), 'alerts.rate_limit_exceeded'));
test('erros: identifica timeout', () => assert.equal(getRequestErrorKey({ code: '57014' }), 'alerts.request_timeout'));
test('erros: bloqueio futuro usa chave personalizada', () => assert.equal(getRequestErrorKey({ code: 'service_future_bookings_blocked' }, { serviceFutureBookingsKey: 'meu_erro' }), 'meu_erro'));
test('erros: retorna null para erro sem mapeamento', () => assert.equal(getRequestErrorKey({ message: 'desconhecido' }), null));
test('erros: considera 429 rate limit', () => assert.equal(isRateLimitError({ status: 429 }), true));
test('erros: erro comum fica fora da categoria rate limit', () => assert.equal(isRateLimitError({ code: 'OTHER' }), false));
test('erros: extrai campos padronizados', () => assert.match(getErrorText({ code: 'ABC', message: 'Falha' }), /abc.*falha/));

for (const [label, error] of [
  ['HTTP status', { status: 429 }],
  ['string status', { status: '429' }],
  ['Edge response', { context: new Response(null, { status: 429 }) }],
  ['database code', { code: 'RATE_LIMIT_EXCEEDED' }],
  ['native request quota', { code: 'over_request_rate_limit' }],
  ['native email quota', { code: 'over_email_send_rate_limit' }],
  ['native SMS quota', { code: 'over_sms_send_rate_limit' }],
  ['native HTTP code', { code: 429 }],
  ['native message', new Error('Request rate limit reached')],
  ['textual HTTP status', new Error('HTTP 429')],
  ['localized attempts', { error_description: 'Muitas tentativas' }],
  ['localized daily limit', { message: 'Limite diário atingido' }],
  ['plain text', 'Too many requests'],
]) {
  test(`erros: ambas as interfaces reconhecem ${label}`, () => {
    assert.equal(isRateLimitError(error), true);
    assert.equal(getRequestErrorKey(error), 'alerts.rate_limit_exceeded');
  });
}

for (const error of [
  { code: 'rate_limit_config_invalid' },
  { code: 'rate_limit_actor_missing' },
  { message: 'resource 42981 not found' },
  { message: 'too many rows returned' },
  { status: 400, message: 'order 429 not found' },
]) {
  test(`erros: não confunde falha comum com limite (${JSON.stringify(error)})`, () => {
    assert.equal(isRateLimitError(error), false);
    assert.equal(getRequestErrorKey(error), null);
  });
}
