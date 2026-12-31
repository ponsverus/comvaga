type Occurrence = { rule_code: string; occurrence_id: string; evidence: Record<string, unknown> };
const SOURCES: Record<string, string> = {
  routine_supervision: 'Supervisao das tarefas agendadas',
  storage_queue: 'Conferencia da fila de arquivos',
  storage_worker: 'Conferencia do trabalhador de arquivos',
  billing_worker: 'Conferencia do trabalhador financeiro',
  asaas_quota: 'Conferencia dos limites do Asaas',
  domain_billing_events: 'Eventos financeiros',
  domain_provider_sync: 'Sincronia das assinaturas',
  domain_notifications: 'Emails de agendamentos',
  domain_auth_email: 'Emails de acesso',
  domain_owner_actions: 'Pedidos financeiros do titular',
  domain_signup_confirmations: 'Emails de cadastro',
  domain_storage_deletions: 'Resultados da fila de arquivos',
  billing_signals: 'Resultados do trabalhador financeiro',
  domain_recovery: 'Conferencia de problemas recuperados',
  delivery_dispatch: 'Disparo dos emails da central',
};

export function buildSourceAlert(item: Occurrence): { subject: string; text: string } | null {
  if (item.rule_code !== 'monitor_source_failure') return null;
  const source = String(item.evidence.monitor_source || '');
  const initial = item.evidence.initial as Record<string, unknown> | undefined;
  if (!SOURCES[source] || !initial || initial.failure_threshold !== 2
    || typeof initial.sqlstate !== 'string' || !/^[A-Z0-9]{5}$/.test(initial.sqlstate)
    || typeof initial.first_failure_at !== 'string' || !Number.isFinite(Date.parse(initial.first_failure_at))
    || typeof initial.last_failure_at !== 'string' || !Number.isFinite(Date.parse(initial.last_failure_at))) {
    throw new Error('invalid_monitor_source_alert');
  }
  return {
    subject: '[Comvaga] Uma fonte da central precisa de conferencia',
    text: [
      'A central registrou duas falhas consecutivas ao conferir esta fonte.',
      'As outras fontes continuam sendo conferidas de forma independente.',
      'Isso indica uma falha na conferencia, e nao comprova falha no trabalho acompanhado.', '',
      `Fonte: ${SOURCES[source]}`, `Identificador da fonte: ${source}`,
      `Codigo do caso: ${item.occurrence_id}`, `Codigo SQL: ${initial.sqlstate}`,
      `Primeira falha: ${initial.first_failure_at}`, `Falha que atingiu o limite: ${initial.last_failure_at}`, '',
      'Confira a fonte e os registros antes de intervir.',
      'Uma conferencia bem-sucedida desta mesma fonte comprova a retomada do acompanhamento.',
    ].join('\n'),
  };
}
