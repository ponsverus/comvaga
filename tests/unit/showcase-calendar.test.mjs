import { formatDateBR } from '../../src/shared/lib/date/formatDateBR.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { getDowFromDateSP } from '../../src/shared/lib/date/calendarLabels.js';
import { buildGoogleCalendarUrl, buildIcsEvent, getCalendarPlatformMode } from '../../src/pages/showcase/booking/calendarExport.js';
import { sanitizeTel } from '../../src/shared/lib/phone.js';

const event = { title: 'Corte, barba', dateISO: '2026-11-16', startHHMM: '09:00', durationMinutes: 45, eventDetails: 'Linha 1\nLinha 2', formatted_address: 'Rua A; 10' };

test('vitrine: data brasileira', () => assert.equal(formatDateBR('2026-11-16'), '16.11.2026'));
test('vitrine: dia da semana em Campinas', () => assert.equal(getDowFromDateSP('2026-11-16'), 1));
test('vitrine: data inválida retorna null', () => assert.equal(getDowFromDateSP('16/11/2026'), null));
test('vitrine: remove caracteres externos de telefone', () => assert.equal(sanitizeTel(' +55 (31) 99999-8888 '), '+5531999998888'));
test('vitrine: plataforma de desktop seleciona ICS', () => assert.equal(getCalendarPlatformMode(), 'ics'));
test('Google Agenda: codifica detalhes e horário UTC', () => {
  const link = new URL(buildGoogleCalendarUrl(event));
  assert.equal(link.hostname, 'calendar.google.com');
  assert.equal(link.searchParams.get('text'), 'Corte, barba');
  assert.equal(link.searchParams.get('dates'), '20261116T120000Z/20261116T124500Z');
  assert.match(link.searchParams.get('details'), /Linha 1/);
});
test('ICS: inclui horários, escape e identificador estável', () => {
  const file = buildIcsEvent({ ...event, uidSeed: 'cliente-001' });
  assert.match(file.filename, /^corte-barba-20261116\.ics$/);
  assert.match(file.content, /DTSTART:20261116T120000Z/);
  assert.match(file.content, /DTEND:20261116T124500Z/);
  assert.match(file.content, /SUMMARY:Corte\\, barba/);
  assert.match(file.content, /LOCATION:Rua A\\; 10/);
  assert.match(file.content, /UID:cliente-001-/);
});
test('ICS: respeita horário final informado', () => {
  const file = buildIcsEvent({ ...event, endHHMM: '10:00' });
  assert.match(file.content, /DTEND:20261116T130000Z/);
});
