import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeBrazilPhone, formatPhoneForDisplay, formatPhoneForWhatsAppLink } from '../../src/shared/lib/phone.js';

const PHONE_DB_RULE = /^\+55[0-9]{10,11}$/;

test('telefone: normaliza celular formatado', () => assert.equal(normalizeBrazilPhone('(31) 99999-8888'), '+5531999998888'));
test('telefone: preserva DDI brasileiro', () => assert.equal(normalizeBrazilPhone('+55 (31) 99999-8888'), '+5531999998888'));
test('telefone: aceita número fixo', () => assert.equal(normalizeBrazilPhone('3133334444'), '+553133334444'));
test('telefone: rejeita número incompleto', () => assert.equal(normalizeBrazilPhone('123'), null));
test('telefone: entrada vazia permanece vazia', () => assert.equal(normalizeBrazilPhone(''), ''));
test('telefone: saídas válidas de normalizeBrazilPhone passam na constraint do banco', () => {
  for (const input of ['(31) 99999-9999', '31999999999', '+55 31 3333-4444', '5531988887777', '3133334444']) {
    const normalized = normalizeBrazilPhone(input);
    assert.match(normalized, PHONE_DB_RULE);
  }
});
test('telefone: remove DDI para leitura', () => assert.equal(formatPhoneForDisplay('+5531999998888'), '31999998888'));
test('telefone: WhatsApp recebe apenas dígitos', () => assert.equal(formatPhoneForWhatsAppLink('+55 (31) 99999-8888'), '5531999998888'));
