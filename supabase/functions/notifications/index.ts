import { escapeHtml } from '../_shared/html.ts';
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient, type SupabaseClient } from "jsr:@supabase/supabase-js@2.118.0";
import { timingSafeTokenMatch } from '../_shared/security.ts';
import { sendOneSignalEmail, OneSignalEmailError, type OneSignalEmail } from '../_shared/onesignal-email.ts';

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

async function getEmailByUserId(supabase: SupabaseClient, userId: string | null | undefined): Promise<string | null> {
  if (!userId) return null;
  const { data, error } = await supabase.auth.admin.getUserById(userId);
  if (error || !data?.user?.email) throw new Error('notification_recipient_unavailable');
  return data.user.email;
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

type Prepared = {
  state: 'unprepared' | 'ready' | 'sent' | 'skipped';
  deliveries: { id: string; status: string }[];
  scheduled_date?: string;
  scheduled_start_time?: string;
};

type RecipientMessage = { recipientKey: string; email: string; subject: string; html: string };
type NotificationAppointment = {
  id: string; date: string; start_time: string; status: string; final_price: number | null;
  professionals: Record<string, unknown> | null; businesses: Record<string, unknown> | null;
  client: Record<string, unknown> | null; services: Record<string, unknown> | null;
};

async function buildDeliveries(
  supabase: SupabaseClient, bookingId: string, event: string, context: Prepared,
): Promise<RecipientMessage[]> {
  const { data: ag, error } = await supabase
    .from('appointments')
    .select(`id, date, start_time, status, final_price, services (name, price, offer_price), professionals (id, name, user_id, business_id), client:clients!appointments_client_id_fkey (id, user_id, name), businesses (id, owner_id, name)`)
    .eq('id', bookingId).single<NotificationAppointment>();
  if (error || !ag) throw new Error('notification_appointment_unavailable');
  const professional = ag.professionals as Record<string, unknown>;
  const business = ag.businesses as Record<string, unknown>;
  const client = ag.client as Record<string, unknown>;
  const service = ag.services as Record<string, unknown>;
  const finalPrice = ag.final_price == null ? null : Number(ag.final_price);
  const effectivePrice = finalPrice != null && Number.isFinite(finalPrice)
    ? finalPrice : Number(service?.offer_price || service?.price || 0);
  const rawServiceName = (service?.name as string | null | undefined) ?? null;
  const d: BookingData = {
    dateBR: formatDateBR(context.scheduled_date || ag.date),
    time: String(context.scheduled_start_time || ag.start_time || '').slice(0, 5),
    clientName: (client?.name as string) || 'Cliente',
    professionalName: (professional?.name as string) || 'Profissional',
    serviceName: rawServiceName && rawServiceName.trim() ? rawServiceName.trim() : null,
    businessName: (business?.name as string) || 'Negócio', amountStr: formatBRL(effectivePrice),
  };
  const profUserId = professional?.user_id as string | null;
  const ownerUserId = business?.owner_id as string;
  const clientUserId = client?.user_id as string | null;
  const isPartner = !!profUserId && profUserId !== ownerUserId;
  const deliveries: RecipientMessage[] = [];
  if (event === 'scheduled') {
    if (isPartner) {
      const partnerEmail = await getEmailByUserId(supabase, profUserId);
      if (partnerEmail) deliveries.push({ recipientKey: `professional:${profUserId}`, email: partnerEmail, ...tplNewBookingForProfessional(d) });
      const ownerEmail = await getEmailByUserId(supabase, ownerUserId);
      if (ownerEmail) deliveries.push({ recipientKey: `owner:${ownerUserId}`, email: ownerEmail, ...tplNewBookingForOwner(d) });
    } else {
      const ownerEmail = await getEmailByUserId(supabase, ownerUserId);
      if (ownerEmail) deliveries.push({ recipientKey: `owner:${ownerUserId}`, email: ownerEmail, ...tplNewBookingForProfessional(d) });
    }
  } else if (event === 'canceled_by_client') {
    if (isPartner) {
      const partnerEmail = await getEmailByUserId(supabase, profUserId);
      if (partnerEmail) deliveries.push({ recipientKey: `professional:${profUserId}`, email: partnerEmail, ...tplCanceledByClientForProfessional(d) });
    } else {
      const ownerEmail = await getEmailByUserId(supabase, ownerUserId);
      if (ownerEmail) deliveries.push({ recipientKey: `owner:${ownerUserId}`, email: ownerEmail, ...tplCanceledByClientForProfessional(d) });
    }
  } else if (event === 'canceled_by_professional' || event === 'reminder_30min') {
    const clientEmail = await getEmailByUserId(supabase, clientUserId);
    if (clientEmail) deliveries.push({ recipientKey: `client:${clientUserId}`, email: clientEmail,
      ...(event === 'reminder_30min' ? tplReminder(d) : tplCanceledByProfessional(d)) });
  }
  return deliveries;
}

Deno.serve(async (req: Request) => {
  const reqSecret = req.headers.get('x-webhook-secret') ?? '';
  if (!WEBHOOK_SECRET || !(await timingSafeTokenMatch(reqSecret, WEBHOOK_SECRET))) return new Response('Unauthorized', { status: 401 });
  if (req.method !== 'POST') return new Response('Method Not Allowed', { status: 405 });
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return new Response('bad json', { status: 400 }); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return new Response('bad json', { status: 400 });
  const record = (body.record ?? body) as Record<string, unknown>;
  if (!record || typeof record !== 'object' || Array.isArray(record)) return new Response('bad record', { status: 400 });
  const logId = typeof body.log_id === 'string' ? body.log_id : '';
  const dispatchToken = typeof body.dispatch_token === 'string' ? body.dispatch_token : null;
  const bookingId = typeof record.id === 'string' ? record.id : '';
  const rawEvent = typeof body.event === 'string' ? body.event : record.status;
  const event = rawEvent === 'new_booking' ? 'scheduled' : rawEvent;
  if (!logId || !bookingId || typeof event !== 'string'
    || !['scheduled','canceled_by_client','canceled_by_professional','reminder_30min'].includes(event)) {
    return new Response('invalid notification identity', { status: 400 });
  }
  const deadline = Date.now() + 35000;
  const remaining = () => {
    const budget = deadline - Date.now();
    if (budget <= 0) throw new Error('notification_dispatch_timeout');
    return Math.min(8000, budget);
  };
  const supabase = createClient(SUPABASE_URL, SERVICE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: (input, init) => {
      const timeout = AbortSignal.timeout(remaining());
      const signal = (init as { signal?: AbortSignal | null } | undefined)?.signal;
      return fetch(input, { ...init, signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
    } },
  });
  let validLog = false;
  const continueBacklog = async () => {
    // A fresh short-lived client can checkpoint/continue after this invocation's send budget ends.
    const control = createClient(SUPABASE_URL, SERVICE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(8000) }) },
    });
    const { error } = await control.rpc('continue_notification_recovery');
    if (error) console.error('notification backlog continuation deferred to scheduler');
  };
  try {
    if (dispatchToken) {
      const { data: started, error } = await supabase.rpc('begin_notification_dispatch', {
        p_log_id: logId, p_appointment_id: bookingId, p_event: event, p_dispatch_token: dispatchToken,
      });
      if (error) throw new Error('notification_dispatch_start_failed');
      if (started !== true) return Response.json({ ok: true, provider_accepted: false, ignored: true });
      validLog = true;
    }
    const prepare = async (deliveries: unknown = null): Promise<Prepared> => {
      const { data, error } = await supabase.rpc('prepare_notification_deliveries', {
        p_log_id: logId, p_appointment_id: bookingId, p_event: event, p_deliveries: deliveries,
        ...(dispatchToken ? { p_dispatch_token: dispatchToken } : {}),
      });
      if (error || !data || !Array.isArray(data.deliveries)
        || !['unprepared','ready','sent','skipped'].includes(data.state)) throw new Error('notification_prepare_failed');
      return data as Prepared;
    };
    let context = await prepare();
    validLog = true;
    if (context.state === 'sent') return Response.json({ ok: true, provider_accepted: true, event, deliveries: 0 });
    if (context.state === 'skipped') return Response.json({ ok: true, provider_accepted: false, skipped: true, event, deliveries: 0 });
    if (context.state === 'unprepared') {
      const recipients = await buildDeliveries(supabase, bookingId, event, context);
      if (!recipients.length) throw new Error('no_recipient_email');
      context = await prepare(recipients.map(d => ({ recipient_key: d.recipientKey, message: {
        to: d.email, subject: d.subject, html: d.html,
        includeUnsubscribed: false, disableClickTracking: false,
      } })));
    }
    for (const delivery of context.deliveries) {
      if (delivery.status === 'accepted') continue;
      remaining();
      const { data: claim, error: claimError } = await supabase.rpc('claim_notification_delivery', {
        p_delivery_id: delivery.id, ...(dispatchToken ? { p_dispatch_token: dispatchToken } : {}),
      });
      if (claimError) throw new Error('notification_claim_failed');
      if (!claim) continue;
      let providerId: string | null = null;
      let sendError: string | null = null;
      let retryAfter: number | null = null;
      try {
        const result = await sendOneSignalEmail(claim.message as OneSignalEmail, {
          appId: ONESIGNAL_APP_ID, apiKey: ONESIGNAL_API_KEY,
          idempotencyKey: claim.idempotency_key, timeoutMs: remaining(),
        });
        providerId = result.id;
      } catch (error) {
        sendError = error instanceof OneSignalEmailError ? error.message : 'notification_send_failed';
        retryAfter = error instanceof OneSignalEmailError && error.retryAfterSeconds !== null
          ? Math.min(2505600, error.retryAfterSeconds) : null;
      }
      const { data: finished, error: finishError } = await supabase.rpc('finish_notification_delivery', {
        p_delivery_id: delivery.id, p_claim_token: claim.claim_token, p_provider_id: providerId,
        p_error: sendError, p_retry_after_seconds: retryAfter,
        ...(dispatchToken ? { p_dispatch_token: dispatchToken } : {}),
      });
      if (finishError || finished !== true) throw new Error('notification_finish_failed');
      // The database has persisted the provider pause. Leave other recipients for recovery.
      if (retryAfter !== null && retryAfter > 0) break;
    }
    const { data: result, error } = await supabase.rpc(
      dispatchToken ? 'complete_notification_dispatch' : 'reconcile_notification_dispatch',
      { p_log_id: logId, ...(dispatchToken ? { p_dispatch_token: dispatchToken } : {}) },
    );
    if (error || !result) throw new Error('notification_reconciliation_failed');
    return Response.json({ ok: result.provider_accepted === true, provider_accepted: result.provider_accepted === true,
      ...(result.state === 'skipped' ? { skipped: true } : {}), event, deliveries: result.deliveries });
  } catch (error) {
    const code = error instanceof Error ? error.message : 'notification_dispatch_failed';
    console.error('notification dispatch failed:', code);
    if (validLog) {
      try {
        const { error: updateError } = dispatchToken
          ? await supabase.rpc('complete_notification_dispatch', {
            p_log_id: logId, p_dispatch_token: dispatchToken, p_error: code,
          })
          : await supabase.from('notifications_logs')
            .update({ status: 'error', error_msg: code }).eq('id', logId).eq('appointment_id', bookingId)
            .neq('status', 'sent').neq('status', 'skipped');
        if (updateError) console.error('notification error state could not be saved');
      } catch { console.error('notification error state could not be saved'); }
    }
    return Response.json({ ok: false, provider_accepted: false, error: 'notification_dispatch_failed' }, { status: 500 });
  } finally {
    if (validLog && dispatchToken) {
      try { await continueBacklog(); }
      catch { console.error('notification backlog continuation deferred to scheduler'); }
    }
  }
});
