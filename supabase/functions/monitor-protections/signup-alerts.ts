type SignupOccurrence = { rule_code: string; occurrence_id: string; evidence: Record<string, unknown> };
const REASONS: Record<string, string> = {
 worker_delayed: 'Rotina de envio com atraso',
 worker_interrupted: 'Processamento interrompido',
 link_preparation_failed: 'Erro ao preparar o link',
 native_confirmation_not_committed: 'Link sem registro válido no Auth',
 confirmation_link_expired: 'Link vencido antes do aceite registrado',
 confirmation_link_replaced: 'Link substituído por outro fluxo de acesso',
 onesignal_timeout: 'Provedor sem retorno no prazo',
 onesignal_network: 'Erro de rede no envio',
 onesignal_http: 'Provedor recusou o pedido',
 onesignal_recipient: 'Provedor recusou o destinatário',
 onesignal_invalid_response: 'Retorno do provedor sem aceite válido',
 onesignal_configuration: 'Credenciais do envio precisam ser revistas',
};
export function buildSignupConfirmationAlert(item: SignupOccurrence): { subject: string; text: string } | null {
 if (item.rule_code !== 'signup_confirmation_pending') return null;
 const attempts = item.evidence.attempts;
 const date = new Date(String(item.evidence.last_attempt_at || ''));
 const job = String(item.evidence.job_id || '');
 if (typeof attempts !== 'number' || !Number.isInteger(attempts) || attempts < 0 || attempts > 5
  || !/^[0-9a-f-]{36}$/i.test(job) || !Number.isFinite(date.getTime())) throw new Error('invalid_signup_alert_context');
 const reason = REASONS[String(item.evidence.reason)] || 'Processamento sem aceite registrado';
 return {
  subject: '[Comvaga] Cadastro com envio pendente',
  text: [
   attempts >= 5
    ? 'Uma conta foi criada, mas o envio do e-mail de cadastro esgotou as tentativas automáticas sem registro de aceite pelo provedor.'
    : item.evidence.reason === 'worker_delayed'
     ? 'Uma conta foi criada, mas o envio do e-mail de cadastro segue pendente por atraso na rotina de envio.'
     : 'Uma conta foi criada, mas o envio do e-mail de cadastro terminou sem registro de aceite pelo provedor.',
   '', 'Consulte o caso indicado abaixo para avaliar uma nova tentativa.', '',
   'O titular pode solicitar um novo link pelo recurso Trocar senha na página de login.', '',
   `Código do caso: ${item.occurrence_id}`, `Registro do envio: ${job}`,
   (attempts === 0 ? 'Registrado em: ' : 'Última tentativa: ') + new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo',
    dateStyle: 'short', timeStyle: 'medium' }).format(date),
   `Motivo registrado: ${reason}`,
  ].join('\n'),
 };
}
