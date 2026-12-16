import test from 'node:test';
import assert from 'node:assert/strict';
import { EMPTY_SERVICE_FORM, timeToMinutes, toNumberOrNull } from '../../src/pages/dashboard/rules/formValues.js';
import { compareAppointmentDateTimeDesc, normalizeStatus, isCancelStatus, isDoneStatus } from '../../src/pages/dashboard/rules/appointmentRules.js';
import { isCancellationScheduled, isScheduledDowngradeSync } from '../../src/pages/dashboard/rules/planRules.js';
import {
  DEFAULT_PROFESSIONAL_AVAILABILITY, normalizeProfessionalAvailability, getAvailabilityForDay,
  getWorkingDaysFromAvailability, formatAvailabilitySummary,
} from '../../src/entities/professional/availability.js';

test('dashboard: o formulário de trabalho inicia com o valor vazio', () => {
  assert.deepEqual(EMPTY_SERVICE_FORM, {
    name: '',
    duration_minutes: '',
    price: '',
    offer_price: '',
    professional_id: '',
  });
});
test('dashboard: horários iniciais abrangem 7 dias', () => assert.equal(DEFAULT_PROFESSIONAL_AVAILABILITY.length, 7));
test('dashboard: horários iniciais ativam apenas dias úteis', () => assert.deepEqual(getWorkingDaysFromAvailability(DEFAULT_PROFESSIONAL_AVAILABILITY), [1, 2, 3, 4, 5]));
test('dashboard: normaliza intervalos', () => {
  const availability = normalizeProfessionalAvailability({ availability: [{ day_of_week: 1, is_active: true, start_time: '09:30:00', end_time: '17:30:00' }] });
  assert.equal(getAvailabilityForDay(availability, 1).start_time, '09:30');
  assert.equal(availability.length, 7);
});
test('dashboard: ignora dia inexistente', () => assert.equal(getAvailabilityForDay([], 9), null));
test('dashboard: resumo sem dias ativos', () => assert.equal(formatAvailabilitySummary([]), 'Sem dias ativos'));
test('dashboard: converte horário para minutos', () => assert.equal(timeToMinutes('09:45'), 585));
test('dashboard: arredonda valor monetário a centavos', () => assert.equal(toNumberOrNull('10.257'), 10.26));
test('dashboard: valor vazio vira null', () => assert.equal(toNumberOrNull(''), null));
test('dashboard: compara agendamentos por hora decrescente', () => {
  const a = { id: 'a', date: '2026-01-01', start_time: '09:00' };
  const b = { id: 'b', date: '2026-01-01', start_time: '10:00' };
  assert.ok(compareAppointmentDateTimeDesc(a, b) > 0);
});
test('dashboard: status sem acento', () => assert.equal(normalizeStatus(' COMPLETED '), 'completed'));
test('dashboard: identifica cancelamento e término', () => { assert.equal(isCancelStatus('CANCELED_BY_CLIENT'), true); assert.equal(isDoneStatus('completed'), true); });
test('dashboard: cancelamento programado', () => assert.equal(isCancellationScheduled({ cancellation_scheduled: true }), true));
test('dashboard: downgrade pendente exige todos os campos', () => {
  assert.equal(isScheduledDowngradeSync({ plan_change_scheduled: true, pending_plan_change_type: 'downgrade', provider_sync_operation: 'apply_downgrade', provider_sync_status: 'pending' }), true);
  assert.equal(isScheduledDowngradeSync({ plan_change_scheduled: true }), false);
});
