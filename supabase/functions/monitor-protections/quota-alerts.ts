type QuotaOccurrence = {
  rule_code: string;
  evidence: Record<string, unknown>;
  opened_at: string;
};

const GROUPS: Record<string, string> = {
  'billing:pool:checkout': 'criar pagamento',
  'billing:pool:reactivate': 'reativar assinatura',
  'billing:pool:recover': 'consultar débitos',
  'billing:pool:background': 'rotinas financeiras',
  'billing:pool:maintenance': 'cancelamentos e ajustes',
};
const PROCEDURES: Record<string, string> = {
  background: 'revisar dados financeiros',
  create_checkout: 'criar pagamento',
  reactivate: 'reativar assinatura',
  recover: 'consultar débitos',
  cancel_subscription: 'cancelar assinatura',
  cancel_checkout: 'cancelar pagamento pendente',
  cancel_downgrade: 'cancelar troca de plano',
};

function units(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new Error('invalid_quota_alert_units');
  }
  return value;
}

// These two messages describe the application's reservation budget, not Asaas usage.
export function buildQuotaAlert(item: QuotaOccurrence): { subject: string; text: string } | null {
  if (!['asaas_pool_quota_warning', 'asaas_pool_quota_blocked'].includes(item.rule_code)) return null;
  const evidence = item.evidence;
  const group = Object.hasOwn(GROUPS, String(evidence.pool)) ? GROUPS[String(evidence.pool)] : null;
  const reserved = units(evidence.reserved_units);
  const limit = units(evidence.limit_units);
  const date = new Date(typeof evidence.detected_at === 'string' ? evidence.detected_at : item.opened_at);
  if (!group || limit === 0 || Number.isNaN(date.getTime())) throw new Error('invalid_quota_alert_context');
  const number = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 });
  const detected = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'medium',
  }).format(date) + ' (horário de Brasília)';
  const accumulated = `Reserva acumulada: ${number.format(reserved)} de ${number.format(limit)} unidades`;

  if (item.rule_code === 'asaas_pool_quota_warning') {
    if (evidence.window_kind !== 'rolling_12h') throw new Error('invalid_quota_alert_window');
    return {
      subject: `[Comvaga] Cota interna de ${group} perto do limite`,
      text: [
        `O grupo ${group} atingiu ${number.format(reserved * 100 / limit)}% da reserva interna de chamadas ao Asaas.`,
        '', accumulated,
        'Período considerado: últimas 12 horas',
        `Detectado em: ${detected}`, '',
        'Este aviso trata da proximidade do limite interno da Comvaga. O consumo real da conta no Asaas deve ser conferido separadamente.', '',
        'Medida recomendada: confira o volume e a origem das tentativas antes de alterar os limites.',
      ].join('\n'),
    };
  }

  const procedure = Object.hasOwn(PROCEDURES, String(evidence.operation)) ? PROCEDURES[String(evidence.operation)] : null;
  const cost = units(evidence.cost_units);
  const window = evidence.window_kind === 'minute' ? 'por minuto'
    : evidence.window_kind === 'rolling_12h' ? 'por período de 12 horas' : null;
  if (!procedure || cost === 0 || !window) throw new Error('invalid_quota_alert_context');
  return {
    subject: `[Comvaga] Cota coletiva impediu uma tentativa de ${procedure}`,
    text: [
      `Uma tentativa de ${procedure} foi impedida pelo limite coletivo do grupo ${group}.`,
      '', `Limite atingido: ${window}`, accumulated,
      `Reserva exigida pela tentativa: ${number.format(cost)} unidades`,
      `Detectado em: ${detected}`, '',
      'A tentativa foi interrompida antes de iniciar as chamadas ao Asaas previstas para essa etapa. Este bloqueio veio da regra interna da Comvaga.', '',
      'Medida recomendada: confira o consumo e as tentativas registradas. Antes de repetir qualquer procedimento financeiro manualmente, verifique o estado atual.',
    ].join('\n'),
  };
}
