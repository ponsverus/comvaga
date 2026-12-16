import { formatDateBR } from '../../src/shared/lib/date/formatDateBR.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { PAGE_SIZE, mergeById } from '../../src/pages/clientArea/activityPagination.js';
import { getStatusText, getStatusColor, sortByDateThenTimeDesc } from '../../src/pages/clientArea/bookingPresentation.js';
import { formatMoneyBR, getAppointmentPrice, getEffectiveServicePrice } from '../../src/shared/lib/money.js';

test('página: limite de itens definido', () => assert.equal(PAGE_SIZE, 50));
test('valor de oferta: menor que o original prevalece', () => assert.equal(getEffectiveServicePrice({ price: 100, offer_price: 80 }), 80));
test('valor de oferta: maior que o original é ignorado', () => assert.equal(getEffectiveServicePrice({ price: 100, offer_price: 120 }), 100));
test('valor de oferta: igual ao original é ignorado', () => assert.equal(getEffectiveServicePrice({ price: 100, offer_price: 100 }), 100));
test('valor de oferta: zero é ignorado', () => assert.equal(getEffectiveServicePrice({ price: 100, offer_price: 0 }), 100));
test('valor de oferta: vazio é ignorado', () => assert.equal(getEffectiveServicePrice({ price: '80', offer_price: '' }), 80));
test('vitrine: usa o valor efetivo devolvido pela consulta', () => {
  assert.equal(getEffectiveServicePrice({ price: 100, offer_price: 80, effective_price: '90.00' }), 90);
});
test('agendamento: valor final registrado permanece preservado', () => assert.equal(getAppointmentPrice({ final_price: 25, services: { price: 100 } }), 25));
test('agendamento: zero é um valor final válido', () => assert.equal(getAppointmentPrice({ final_price: 0, services: { price: 100 } }), 0));
test('agendamento: valor final inválido usa o valor do trabalho', () => assert.equal(getAppointmentPrice({ final_price: 'invalido', services: { price: 100, offer_price: 80 } }), 80));
test('agendamento: valor final negativo usa o valor do trabalho', () => assert.equal(getAppointmentPrice({ final_price: -1, services: { price: 70 } }), 70));
test('moeda: apresenta duas casas e separador decimal', () => assert.equal(formatMoneyBR(12.5), '12,50'));
test('moeda: entrada inválida retorna zero', () => assert.equal(formatMoneyBR('inválido'), '0,00'));
test('data: apresenta no formato brasileiro', () => assert.equal(formatDateBR('2026-11-14'), '14.11.2026'));
test('data: vazia', () => assert.equal(formatDateBR(''), ''));
test('data: permite manter o rótulo da tela se estiver vazia', () => assert.equal(formatDateBR(null, 'Selecionar'), 'Selecionar'));
test('lista: combina sem duplicar IDs e preserva o primeiro registro', () => assert.deepEqual(mergeById([{ id: 1, price: 'original' }], [{ id: 1, price: 'nova' }, { id: 2 }]), [{ id: 1, price: 'original' }, { id: 2 }]));
test('lista: descarta entradas sem ID', () => assert.deepEqual(mergeById([], [{ name: 'sem ID' }, { id: 'a' }]), [{ id: 'a' }]));
test('status: cancelamento profissional retorna cancelado', () => assert.equal(getStatusText('canceled_by_professional'), 'Cancelado'));
test('status: fallback preserva o texto na tela', () => assert.equal(getStatusText('pending'), 'pending'));
test('status: agendado recebe classe azul', () => assert.match(getStatusColor('scheduled'), /blue/));
test('lista: organiza datas e horas recentes primeiro sem alterar a original', () => {
  const original = [{ id: 1, date: '2026-01-02', start_time_label: '09:00' }, { id: 2, date: '2026-01-02', start_time_label: '11:00' }, { id: 3, date: '2026-01-03', start_time_label: '08:00' }];
  assert.deepEqual(sortByDateThenTimeDesc(original).map(x => x.id), [3, 2, 1]);
  assert.equal(original[0].id, 1);
});
