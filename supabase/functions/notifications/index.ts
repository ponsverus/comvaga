import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2.118.0";
import { timingSafeTokenMatch } from '../_shared/security.ts';

const ONESIGNAL_APP_ID = Deno.env.get('ONESIGNAL_APP_ID') ?? '';
const ONESIGNAL_API_KEY = Deno.env.get('ONESIGNAL_API_KEY') ?? '';
const WEBHOOK_SECRET = Deno.env.get('WEBHOOK_SECRET') ?? '';
const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

function formatDateBR(raw: unknown): string {
  const s = String(raw ?? '');
  const [y, m, d] = s.slice(0, 10).split('-');
  if (!y || !m || !d) return s;
  return `${d}.${m}.${y}`;
}

function formatBRL(value: unknown): string {
  return Number(value ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

const DARK_300 = '#000000';
const DARK_200 = '#0d0d0d';
const BORDER = '#1f2937';
const PRIMARY = '#FFD700';
const FONT_STACK = "'Roboto Condensed', -apple-system, 'Segoe UI', Roboto, sans-serif";

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function baseLayout(accentColor: string, headerTitle: string, headerSub: string, badgeText: string, body: string): string {
  const safeHeaderTitle = escapeHtml(headerTitle);
  const safeHeaderSub = escapeHtml(headerSub);
  const safeBadgeText = escapeHtml(badgeText);

  return `<div style="font-family:${FONT_STACK};max-width:480px;margin:0 auto;background:${DARK_300};color:#fff;border-radius:3px;overflow:hidden;border:1px solid ${BORDER}">` +
    `<div style="background:${accentColor};padding:20px 24px">` +
    `<table role="presentation" style="width:100%;border-collapse:collapse"><tr>` +
    `<td style="vertical-align:middle"><h1 style="margin:0;font-size:18px;color:#000;font-weight:700;letter-spacing:0.3px">${safeHeaderTitle}</h1>` +
    `<p style="margin:2px 0 0;font-size:12px;color:#000;opacity:0.7;text-transform:uppercase">${safeHeaderSub}</p></td>` +
    `<td style="text-align:right;vertical-align:middle;white-space:nowrap">` +
    `<span style="display:inline-block;padding:4px 12px;border-radius:9999px;font-size:11px;font-weight:700;letter-spacing:0.5px;background:rgba(0,0,0,0.15);color:#000;border:1px solid rgba(0,0,0,0.3)">${safeBadgeText}</span>` +
    `</td></tr></table></div>` +
    `<div style="padding:28px 24px;background:${DARK_200}">${body}</div>` +
    `<div style="padding:14px 24px;background:${DARK_300};font-size:10px;color:#555;text-align:center;letter-spacing:1.5px">COMVAGA</div>` +
    `</div>`;
}

function strong(text: string): string {
  return `<strong style="color:${PRIMARY};font-weight:700">${escapeHtml(text)}</strong>`;
}

function paragraph(html: string): string {
  return `<p style="margin:0;font-size:15px;line-height:1.7;color:#e5e7eb">${html}</p>`;
}

function note(text: string): string {
  return `<p style="margin:18px 0 0;font-size:13px;color:#9ca3af;line-height:1.5">${escapeHtml(text)}</p>`;
}

type BookingData = {
  dateBR: string;
  time: string;
  clientName: string;
  professionalName: string;
  serviceName: string | null;
  businessName: string;
  amountStr: string;
};

async function updateNotificationState(
  supabase: ReturnType<typeof createClient>,
  logId: string | null,
  status: 'sent' | 'error',
  options: { errorMsg?: string; event?: string; bookingId?: string } = {}
) {
  const { errorMsg, event, bookingId } = options;

  if (logId) {
    await supabase
      .from('notifications_logs')
      .update({
        status,
        ...(status === 'sent' ? { sent_at: new Date().toISOString() } : {}),
        ...(errorMsg ? { error_msg: errorMsg } : {}),
      })
      .eq('id', logId);
  }

  if (status === 'sent' && event === 'reminder_30min' && bookingId) {
    await supabase
      .from('appointments')
      .update({ reminder_sent: true })
      .eq('id', bookingId)
      .eq('reminder_sent', false);
  }
}

async function getEmailByUserId(supabase: ReturnType<typeof createClient>, userId: string | null | undefined): Promise<string | null> {
  if (!userId) return null;
  const { data } = await supabase.auth.admin.getUserById(userId);
  return data?.user?.email ?? null;
}

async function sendEmail(to: string, subject: string, html: string): Promise<string | null> {
  const res = await fetch('https://onesignal.com/api/v1/notifications', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Key ${ONESIGNAL_API_KEY}` },
    body: JSON.stringify({ app_id: ONESIGNAL_APP_ID, email_subject: subject, email_body: html, include_email_tokens: [to] }),
  });

  if (!res.ok) return `onesignal_http_status:${res.status}`;

  const result = await res.json().catch(() => null) as { id?: unknown; errors?: unknown } | null;
  const errors = result?.errors;
  if (errors != null && (typeof errors !== 'object' || Object.keys(errors).length > 0)) {
    return 'onesignal_recipient_error';
  }
  if (typeof result?.id !== 'string' || !result.id.trim()) {
    return 'onesignal_acceptance_missing';
  }
  return null;
}

function tplNewBookingForProfessional(d: BookingData) {
  const body = paragraph(
    (d.serviceName
      ? `Você tem um novo agendamento de ${strong(d.serviceName)} `
      : `Você tem um novo agendamento `) +
    `com o cliente ${strong(d.clientName)}, marcado para o dia ${strong(d.dateBR)} às ${strong(d.time)}. ` +
    `O valor é de ${strong(d.amountStr)}.`
  );
  return { subject: `Novo agendamento - ${d.dateBR} às ${d.time}`, html: baseLayout(PRIMARY, 'Novo agendamento', d.businessName, 'NOVO', body) };
}

function tplNewBookingForOwner(d: BookingData) {
  const body = paragraph(
    (d.serviceName
      ? `O profissional ${strong(d.professionalName)} tem um novo agendamento de ${strong(d.serviceName)} `
      : `O profissional ${strong(d.professionalName)} tem um novo agendamento `) +
    `com o cliente ${strong(d.clientName)}, marcado para o dia ${strong(d.dateBR)} às ${strong(d.time)}. ` +
    `O valor é de ${strong(d.amountStr)}.`
  );
  return { subject: `Novo agendamento - ${d.dateBR} às ${d.time}`, html: baseLayout(PRIMARY, 'Novo agendamento', d.businessName, 'NOVO', body) };
}

function tplCanceledByClientForProfessional(d: BookingData) {
  const body = paragraph(
    d.serviceName
      ? `O cliente ${strong(d.clientName)} cancelou o agendamento de ${strong(d.serviceName)} que você tinha marcado para o dia ${strong(d.dateBR)} às ${strong(d.time)}.`
      : `O cliente ${strong(d.clientName)} cancelou o agendamento que você tinha marcado para o dia ${strong(d.dateBR)} às ${strong(d.time)}.`
  ) + note('O horário já está disponível novamente para novos agendamentos.');
  return { subject: `Agendamento cancelado pelo cliente - ${d.dateBR}`, html: baseLayout('#EF4444', 'Agendamento cancelado', d.businessName, 'CANCELADO', body) };
}

function tplCanceledByProfessional(d: BookingData) {
  const body = paragraph(
    d.serviceName
      ? `Seu agendamento de ${strong(d.serviceName)} com ${strong(d.professionalName)}, marcado para o dia ${strong(d.dateBR)} às ${strong(d.time)}, foi cancelado pelo estabelecimento.`
      : `Seu agendamento com ${strong(d.professionalName)}, marcado para o dia ${strong(d.dateBR)} às ${strong(d.time)}, foi cancelado pelo estabelecimento.`
  ) + note('Entre em contato com o estabelecimento para reagendar, se desejar.');
  return { subject: `Seu agendamento foi cancelado - ${d.dateBR}`, html: baseLayout('#EF4444', 'Agendamento cancelado', d.businessName, 'CANCELADO', body) };
}

function tplReminder(d: BookingData) {
  const body = paragraph(
    d.serviceName
      ? `Seu agendamento de ${strong(d.serviceName)} com ${strong(d.professionalName)} é hoje, dia ${strong(d.dateBR)}, às ${strong(d.time)}.`
      : `Seu agendamento com ${strong(d.professionalName)} é hoje, dia ${strong(d.dateBR)}, às ${strong(d.time)}.`
  ) + note('Faltam aproximadamente 30 minutos. Fique atento ao horário.');
  return { subject: `Lembrete: seu agendamento é em ${d.time} - ${d.dateBR}`, html: baseLayout('#3B82F6', 'Lembrete de agendamento', d.businessName, 'LEMBRETE', body) };
}

Deno.serve(async (req: Request) => {
  const reqSecret = req.headers.get('x-webhook-secret') ?? '';
  if (!WEBHOOK_SECRET || !(await timingSafeTokenMatch(reqSecret, WEBHOOK_SECRET))) return new Response('Unauthorized', { status: 401 });

  let body: Record<string, unknown>;
  try { body = await req.json(); }
  catch { return new Response('bad json', { status: 400 }); }

  const record = (body.record ?? body) as Record<string, unknown>;
  const logId = (body.log_id as string) ?? null;
  const rawEvent = (body.event as string) ?? record.status as string;
  const bookingId = record.id as string | undefined;

  if (!bookingId) return new Response('missing id', { status: 400 });

  const event = rawEvent === 'new_booking' ? 'scheduled' : rawEvent;
  const validEvents = ['scheduled', 'canceled_by_client', 'canceled_by_professional', 'reminder_30min'];
  const supabase = createClient(SUPABASE_URL, SERVICE_KEY);

  if (!event || !validEvents.includes(event)) {
    await updateNotificationState(supabase, logId, 'error', { errorMsg: `invalid_event:${String(rawEvent ?? '')}`, event, bookingId });
    return new Response('invalid event', { status: 200 });
  }

  const { data: ag, error } = await supabase
    .from('appointments')
    .select(`id, date, start_time, status, final_price, services (name, price, offer_price), professionals (id, name, user_id, business_id), client:clients!appointments_client_id_fkey (id, user_id, name), businesses (id, owner_id, name)`)
    .eq('id', bookingId)
    .single();

  if (error || !ag) {
    console.error('appointment not found:', error);
    await updateNotificationState(supabase, logId, 'error', { errorMsg: `appointment not found: ${error?.message ?? 'null'}`, event, bookingId });
    return new Response('not found', { status: 404 });
  }

  const professional = ag.professionals as Record<string, unknown>;
  const business = ag.businesses as Record<string, unknown>;
  const client = ag.client as Record<string, unknown>;
  const service = ag.services as Record<string, unknown>;

  const finalPrice = ag.final_price == null ? null : Number(ag.final_price);
  const effectivePrice = finalPrice != null && Number.isFinite(finalPrice)
    ? finalPrice
    : Number(service?.offer_price || service?.price || 0);

  const rawServiceName = (service?.name as string | null | undefined) ?? null;

  const d: BookingData = {
    dateBR: formatDateBR(ag.date),
    time: String(ag.start_time || '').slice(0, 5),
    clientName: (client?.name as string) || 'Cliente',
    professionalName: (professional?.name as string) || 'Profissional',
    serviceName: rawServiceName && rawServiceName.trim() ? rawServiceName.trim() : null,
    businessName: (business?.name as string) || 'Negócio',
    amountStr: formatBRL(effectivePrice),
  };

  const profUserId = professional?.user_id as string | null;
  const ownerUserId = business?.owner_id as string;
  const clientUserId = client?.user_id as string | null;
  const isPartner = !!profUserId && profUserId !== ownerUserId;

  const deliveries: { email: string; subject: string; html: string }[] = [];
  const errors: string[] = [];

  if (event === 'scheduled') {
    if (isPartner) {
      const partnerEmail = await getEmailByUserId(supabase, profUserId);
      if (partnerEmail) deliveries.push({ email: partnerEmail, ...tplNewBookingForProfessional(d) });
      const ownerEmail = await getEmailByUserId(supabase, ownerUserId);
      if (ownerEmail) deliveries.push({ email: ownerEmail, ...tplNewBookingForOwner(d) });
    } else {
      const ownerEmail = await getEmailByUserId(supabase, ownerUserId);
      if (ownerEmail) deliveries.push({ email: ownerEmail, ...tplNewBookingForProfessional(d) });
    }
  } else if (event === 'canceled_by_client') {
    if (isPartner) {
      const partnerEmail = await getEmailByUserId(supabase, profUserId);
      if (partnerEmail) deliveries.push({ email: partnerEmail, ...tplCanceledByClientForProfessional(d) });
    } else {
      const ownerEmail = await getEmailByUserId(supabase, ownerUserId);
      if (ownerEmail) deliveries.push({ email: ownerEmail, ...tplCanceledByClientForProfessional(d) });
    }
  } else if (event === 'canceled_by_professional') {
    const tpl = tplCanceledByProfessional(d);
    const clientEmail = await getEmailByUserId(supabase, clientUserId);
    if (clientEmail) deliveries.push({ email: clientEmail, ...tpl });
  } else if (event === 'reminder_30min') {
    const tpl = tplReminder(d);
    const clientEmail = await getEmailByUserId(supabase, clientUserId);
    if (clientEmail) deliveries.push({ email: clientEmail, ...tpl });
  }

  if (deliveries.length === 0) {
    console.warn('no recipient resolved', bookingId, event);
    await updateNotificationState(supabase, logId, 'error', { errorMsg: 'no_recipient_email', event, bookingId });
    return new Response('no recipient', { status: 200 });
  }

  for (const delivery of deliveries) {
    const error = await sendEmail(delivery.email, delivery.subject, delivery.html);
    if (error) errors.push(error);
  }

  const providerAccepted = errors.length === 0;
  if (providerAccepted) {
    await updateNotificationState(supabase, logId, 'sent', { event, bookingId });
  } else {
    await updateNotificationState(supabase, logId, 'error', { errorMsg: errors.join(' | '), event, bookingId });
  }

  return Response.json({ ok: providerAccepted, provider_accepted: providerAccepted, event, deliveries: deliveries.length });
});
