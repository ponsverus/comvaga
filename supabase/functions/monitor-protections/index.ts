import { buildRoutineAlert } from './routine-alerts.ts';
import { buildSourceAlert } from './source-alerts.ts';
import { buildStorageDeleteAlert } from './storage-alerts.ts';
import { requiredEnv } from '../_shared/env.ts';
import { escapeHtml } from '../_shared/html.ts';
import { buildSignupConfirmationAlert } from './signup-alerts.ts';
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2.118.0";
import { buildQuotaAlert } from "./quota-alerts.ts";
import { sendOneSignalEmail } from "../_shared/onesignal-email.ts";

const SUPPORT_EMAIL = "suporte@comvaga.com.br";
const RULE_LABELS: Record<string, string> = {
  billing_worker_transport_timeout: "Chamada do worker de faturamento expirou no pg_net",
  billing_worker_http_error: "Worker de faturamento respondeu com erro HTTP",
  billing_worker_no_http_result: "Chamada do worker de faturamento sem resposta HTTP",
  billing_worker_unconfirmed: "Worker de faturamento respondeu, mas deixou de registrar o término",
  billing_worker_partial_failure: "Rotina financeira terminou com falha em uma etapa",
  billing_event_dead_letter: "Evento de faturamento esgotou 8 tentativas",
  provider_sync_failed: "Sincronia da assinatura esgotou 8 tentativas",
  provider_sync_unconfirmed: "Sincronia da assinatura teve dois resultados sem retorno confirmado",
  notification_error: "Falha no envio de email de aviso",
  notification_delayed: "Email de agendamento com envio atrasado ou sem retorno confirmado",
  auth_email_error: "Falha no envio de email de login",
  auth_email_unconfirmed: "Email de acesso com envio sem retorno confirmado",
  reactivation_pending_twice: "Retomada pendente após 2 conferências",
  cancel_pending_twice: "Cancelamento pendente após 2 conferências",
  cancel_db_sync_failed: "Asaas confirmou cancelamento; sincronia local falhou",
  reactivation_verification_unavailable: "Foi impossível verificar a retomada no Asaas em 2 tentativas",
  cancel_verification_unavailable: "Foi impossível verificar o cancelamento no Asaas em 2 tentativas",
  reactivation_failed: "Retomada encerrada sem ser finalizada; conferir causa",
  reactivation_reconciliation_failed: "Retomada: falha local de acerto em 2 tentativas",
  cancel_reconciliation_failed: "Cancelamento: falha local de acerto em 2 tentativas",
};
const SAFE_ACTIONS: Record<string, string> = {
  billing_worker_partial_failure: "Confira o resumo da rodada e os registros de origem. Evite repetir etapas financeiras sem verificar o estado no Asaas.",
  provider_sync_unconfirmed: "Confira os registros da rotina e o estado da assinatura no Asaas. As retomadas seguem ativas; evite forcar valores no banco.",
  notification_delayed: "Confira a fila e os registros do envio. A espera por si so jamais comprova recusa do provedor.",
  auth_email_unconfirmed: "Confira o envio pelo identificador da mensagem. Resultado incerto jamais comprova recusa ou entrega.",
  billing_worker_transport_timeout: "Verifique o estado final da rodada e dos eventos; nunca repita o faturamento automaticamente.",
  billing_worker_http_error: "Confira o código HTTP, os logs da rotina e os eventos pendentes antes de uma nova tentativa.",
  billing_worker_no_http_result: "Confira se a rotina rodou e o estado dos eventos; nunca repita o faturamento automaticamente.",
  billing_worker_unconfirmed: "Confira o resumo da rotina e o registro da rodada antes de uma nova tentativa.",
  reactivation_verification_unavailable: "Verifique disponibilidade e credenciais do Asaas; consulte a assinatura no painel e repita a conferência. Nunca force o estado no banco.",
  cancel_verification_unavailable: "Verifique disponibilidade e credenciais do Asaas; confirme a assinatura no painel e repita a conferência. Nunca force o cancelamento no banco.",
  reactivation_failed: "Confira a causa e as faturas no Asaas; após corrigir, inicie uma nova retomada pelo fluxo próprio.",
  reactivation_reconciliation_failed: "Confira o erro no banco e o estado confirmado no Asaas; repita o acerto pelo fluxo validado, sem editar o status diretamente.",
  cancel_reconciliation_failed: "Confira o erro no banco e confirme o estado no Asaas antes de repetir o acerto pelo fluxo validado.",
  cancel_db_sync_failed: "Confirme no Asaas que a assinatura foi removida e use o acerto validado para atualizar o banco.",
};
type Occurrence = {
  occurrence_id: string;
  claim_token: string;
  email_idempotency_key: string;
  rule_code: string;
  business_id: string | null;
  evidence: Record<string, unknown>;
  opened_at: string;
};
function emailText(item: Occurrence): string {
  const lines = [
    "Comvaga - salvaguarda para conferência humana",
    "",
    "Motivo: " + (RULE_LABELS[item.rule_code] || item.rule_code),
    "Negócio: " + (item.business_id || "inaplicável"),
    "Ocorrência: " + item.occurrence_id,
    "Detectado em: " + item.opened_at,
    ...(SAFE_ACTIONS[item.rule_code] ? ["Medida segura: " + SAFE_ACTIONS[item.rule_code]] : []),
  ];
  for (const [key, value] of Object.entries(item.evidence || {})) {
    if (value !== null && value !== undefined && value !== "") {
      const detail = typeof value === 'object' ? JSON.stringify(value) : String(value);
      lines.push(key + ": " + detail.slice(0, 500));
    }
  }
  lines.push("", "Conferir a ocorrência e os registros de origem antes de qualquer medida.");
  return lines.join("\n");
}
function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (error && typeof error === "object" && "message" in error) {
    return String((error as { message?: unknown }).message);
  }
  return String(error);
}
async function sendAlert(item: Occurrence): Promise<string> {
  if (!item.email_idempotency_key) throw new Error('monitor_idempotency_key_missing');
  const formattedAlert = buildSourceAlert(item) || buildQuotaAlert(item) || buildSignupConfirmationAlert(item) || buildStorageDeleteAlert(item) || buildRoutineAlert(item);
  const result = await sendOneSignalEmail({
    to: SUPPORT_EMAIL,
    subject: formattedAlert?.subject || ("[Comvaga] Salvaguarda requer conferência: " +
      (RULE_LABELS[item.rule_code] || item.rule_code)),
    preheader: (formattedAlert ? "Registro " : "Ocorrência ") + item.occurrence_id,
    html: "<pre style=\"font:14px/1.5 sans-serif;white-space:pre-wrap\">" +
      escapeHtml(formattedAlert?.text || emailText(item)) + "</pre>",
    includeUnsubscribed: true,
    disableClickTracking: true,
  }, {
    appId: requiredEnv("ONESIGNAL_APP_ID"), apiKey: requiredEnv("ONESIGNAL_API_KEY"),
    idempotencyKey: item.email_idempotency_key, timeoutMs: 10000,
  });
  return result.id;
}
Deno.serve(async (request) => {
  if (request.method !== "POST") {
    return new Response("Method Not Allowed", { status: 405 });
  }
  const workerSecret = request.headers.get("x-billing-worker-secret")?.trim() || "";
  if (!workerSecret) return new Response("Unauthorized", { status: 401 });
  const body = await request.json().catch(() => ({}));
  const dispatchToken = typeof body?.dispatch_token === 'string' && /^[0-9a-f-]{36}$/i.test(body.dispatch_token) ? body.dispatch_token : null;
  try {
    const admin = createClient(requiredEnv("SUPABASE_URL"), requiredEnv("SUPABASE_SERVICE_ROLE_KEY"), {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(8000) }) },
    });
    let accepted = 0;
    let failed = 0;
    const startedAt = Date.now();
    for (let index = 0; index < 100 && Date.now() - startedAt < 60_000; index++) {
      const { data: item, error: claimError } = await admin.rpc("claim_monitor_email", {
        p_worker_secret: workerSecret,
      }).maybeSingle();
      if (claimError) {
        if (claimError.message?.includes("invalid_worker_secret")) {
          return new Response("Unauthorized", { status: 401 });
        }
        throw claimError;
      }
      if (!item) break;
      const occurrence = item as Occurrence;
      let providerId: string | null = null;
      let sendError: string | null = null;
      let retryAfterSeconds: number | null = null;
      try {
        providerId = await sendAlert(occurrence);
        accepted++;
      } catch (error) {
        retryAfterSeconds = error && typeof error === 'object' && 'retryAfterSeconds' in error
          ? Number.isSafeInteger(error.retryAfterSeconds) ? Number(error.retryAfterSeconds) : null : null;
        sendError = errorMessage(error).slice(0, 500);
        failed++;
      }
      const { data: finished, error: finishError } = await admin.rpc("finish_monitor_email", {
        p_occurrence_id: occurrence.occurrence_id,
        p_claim_token: occurrence.claim_token,
        p_provider_id: providerId,
        p_error: sendError,
        p_retry_after_seconds: retryAfterSeconds,
      });
      if (finishError || !finished) {
        throw new Error("monitor_email_finish_failed: " + errorMessage(finishError || "claim_expired"));
      }
      if (retryAfterSeconds !== null) break;
    }
    try {
      const { error: continuationError } = await admin.rpc('continue_monitor_delivery', { p_dispatch_token: dispatchToken });
      if (continuationError) console.error('monitor continuation deferred to scheduler');
    } catch {
      console.error('monitor continuation deferred to scheduler');
    }
    return Response.json({ accepted, failed });
  } catch (error) {
    console.error("monitor protection dispatch failed:", errorMessage(error));
    return Response.json({ error: "monitor_dispatch_failed" }, { status: 500 });
  }
});
