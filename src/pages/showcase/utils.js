export function formatDateBR(ymd) {
  if (!ymd) return '';
  const [y, m, d] = String(ymd).split('-');
  if (!y || !m || !d) return String(ymd);
  return `${d}.${m}.${y}`;
}

export function getDowFromDateSP(dateStr) {
  if (!dateStr) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr).trim());
  if (!match) return null;
  const [, year, month, day] = match;
  return new Date(Date.UTC(Number(year), Number(month) - 1, Number(day))).getUTCDay();
}

function pad2(value) {
  return String(value).padStart(2, '0');
}

function parseSaoPauloDateTime(dateISO, timeValue) {
  const normalizedTime = String(timeValue || '00:00').slice(0, 5);
  return new Date(`${dateISO}T${normalizedTime}:00-03:00`);
}

function formatUtcCalendarDate(date) {
  return `${date.getUTCFullYear()}${pad2(date.getUTCMonth() + 1)}${pad2(date.getUTCDate())}T${pad2(date.getUTCHours())}${pad2(date.getUTCMinutes())}${pad2(date.getUTCSeconds())}Z`;
}

function escapeIcsText(value) {
  return String(value || '')
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

function slugifyFilePart(value) {
  return String(value || 'evento')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'evento';
}

export function getCalendarPlatformMode() {
  if (typeof navigator === 'undefined') return 'chooser';
  const ua = navigator.userAgent || '';
  const platform = navigator.platform || '';
  const maxTouchPoints = navigator.maxTouchPoints || 0;
  const isAndroid = /Android/i.test(ua);
  const isIPhone = /iPhone/i.test(ua);
  const isIPad = /iPad/i.test(ua) || (platform === 'MacIntel' && maxTouchPoints > 1);
  const isMac = /Mac/i.test(platform) && maxTouchPoints <= 1;

  if (isAndroid) return 'google-with-fallback';
  if (isIPhone || isIPad || isMac) return 'ics';
  return 'ics';
}

function getCalendarEndDate(dateISO, startHHMM, endHHMM, durationMinutes) {
  const start = parseSaoPauloDateTime(dateISO, startHHMM);
  if (endHHMM) return parseSaoPauloDateTime(dateISO, endHHMM);
  return new Date(start.getTime() + durationMinutes * 60000);
}

export function buildGoogleCalendarUrl({ title, dateISO, startHHMM, endHHMM, durationMinutes, eventDetails, formatted_address }) {
  const start = parseSaoPauloDateTime(dateISO, startHHMM);
  const end = getCalendarEndDate(dateISO, startHHMM, endHHMM, durationMinutes);
  const details = [eventDetails, formatted_address ? `Local: ${formatted_address}` : ''].filter(Boolean).join('\n');
  return `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(title)}&dates=${formatUtcCalendarDate(start)}/${formatUtcCalendarDate(end)}&ctz=America%2FSao_Paulo&details=${encodeURIComponent(details)}&location=${encodeURIComponent(formatted_address || '')}&sf=true&output=xml`;
}

export function buildIcsEvent({ title, dateISO, startHHMM, endHHMM, durationMinutes, eventDetails, formatted_address, uidSeed }) {
  const start = parseSaoPauloDateTime(dateISO, startHHMM);
  const end = getCalendarEndDate(dateISO, startHHMM, endHHMM, durationMinutes);
  const dtStamp = formatUtcCalendarDate(new Date());
  const dtStart = formatUtcCalendarDate(start);
  const dtEnd = formatUtcCalendarDate(end);
  const uid = `${slugifyFilePart(uidSeed || title)}-${dtStart}@comvaga`;
  const content = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Comvaga//Agenda//PT-BR',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTAMP:${dtStamp}`,
    `DTSTART:${dtStart}`,
    `DTEND:${dtEnd}`,
    `SUMMARY:${escapeIcsText(title)}`,
    `DESCRIPTION:${escapeIcsText(eventDetails)}`,
    `LOCATION:${escapeIcsText(formatted_address)}`,
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    'DESCRIPTION:Lembrete de agendamento',
    'TRIGGER:-PT30M',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
  return {
    content,
    filename: `${slugifyFilePart(title)}-${String(dateISO || '').replace(/-/g, '')}.ics`,
  };
}

export function getEffectiveServicePrice(s) {
  const price = Number(s?.price ?? 0);
  const offerPrice = Number(s?.offer_price ?? 0);
  const hasDiscount = Number.isFinite(offerPrice) && offerPrice > 0 && offerPrice < price;
  return hasDiscount ? offerPrice : price;
}

export function sanitizeTel(raw) {
  const v = String(raw || '').trim();
  if (!v) return '';
  return v.replace(/[^\d+]/g, '');
}
