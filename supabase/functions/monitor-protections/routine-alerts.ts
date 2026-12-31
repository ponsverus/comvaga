type Occurrence = { rule_code: string; occurrence_id: string; evidence: Record<string, unknown> };
const REASONS: Record<string, string> = {
  consecutive_failures: 'A rotina atingiu o limite de falhas consecutivas previsto para aviso.',
  run_unconfirmed: 'Uma rodada segue sem término registrado além do prazo permitido. O resultado permanece incerto.',
  success_overdue: 'A rotina passou do prazo permitido sem registrar sucesso.',
  work_overdue: 'A rotina iniciou o trabalho, mas ainda precisa concluir seus lotes dentro do prazo previsto. Confira o progresso registrado.',
  job_missing: 'A rotina esperada deixou de constar no agendador.',
  job_disabled: 'A rotina está desligada, mas segue prevista como ativa no acompanhamento.',
  job_ambiguous: 'Há mais de uma rotina com o mesmo nome. Confira qual deve ser supervisionada.',
  history_disabled: 'O histórico de rodadas do cron está desligado. O acompanhamento perdeu essa fonte de evidências.',
};

export function buildRoutineAlert(item: Occurrence): { subject: string; text: string } | null {
  if (item.evidence.source === 'business_reconciliation') {
    return { subject: '[Comvaga] Revisao de assinatura requer conferencia', text: [
      'A revisao de uma assinatura precisa concluir suas etapas.',
      'As retomadas seguem ativas, com limites por rodada e espera do provedor.',
      'Confira o registro antes de repetir qualquer medida financeira.', '',
      `Codigo do caso: ${item.occurrence_id}`,
      `Etapa pendente: ${String(item.evidence.phase)}`,
      `Falhas confirmadas na etapa: ${String(item.evidence.failed_checks)}`,
    ].join('\n') };
  }
  if (item.evidence.source === 'daily_overdue_cycle') {
    const { cycle_id, local_date, summary } = item.evidence;
    const failed = Number((summary as Record<string, unknown> | undefined)?.failed || 0);
    if (typeof cycle_id !== 'string' || !/^[0-9a-f-]{36}$/i.test(cycle_id)
      || typeof local_date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(local_date)
      || !Number.isSafeInteger(failed) || failed < 0) throw new Error('invalid_overdue_cycle_context');
    return { subject: '[Comvaga] Revisao financeira diaria requer conferencia', text: [
      failed > 0 ? 'A revisao diaria registrou negocios com etapas sem sucesso.'
        : 'A revisao diaria ainda precisa concluir suas etapas dentro do prazo esperado.',
      'Uma parte concluida difere da rodada inteira concluida.',
      'Confira os registros antes de repetir qualquer medida financeira.',
      'As retomadas seguem os controles de prazo e de espera do provedor.', '',
      `Codigo do caso: ${item.occurrence_id}`, `Rodada: ${cycle_id}`, `Data da rodada: ${local_date}`,
      `Negocios com falha registrada: ${failed}`,
    ].join('\n') };
  }
  if (item.rule_code !== 'scheduled_routine_issue') return null;
  const initial = item.evidence.initial as Record<string, unknown> | undefined;
  const name = item.evidence.routine_name;
  if (!initial || typeof name !== 'string' || !/^[a-z][a-z0-9_-]{0,99}$/.test(name)
    || typeof initial.display_name !== 'string' || initial.display_name.length > 120
    || !REASONS[String(initial.issue)]
    || !Number.isInteger(initial.failure_threshold) || Number(initial.failure_threshold) < 1
    || !Number.isInteger(initial.observed_failures) || Number(initial.observed_failures) < 0
    || !Number.isFinite(initial.max_success_seconds) || Number(initial.max_success_seconds) <= 0
    || !Number.isFinite(initial.max_run_seconds) || Number(initial.max_run_seconds) <= 0) {
    throw new Error('invalid_routine_alert_context');
  }
  // Only immutable initial evidence enters the provider payload. Updating the case with
  // later observations or recovery must not change a retry under the same provider key.
  return {
    subject: '[Comvaga] Rotina precisa de conferência',
    text: [
      REASONS[String(initial.issue)], '',
      `Rotina: ${initial.display_name}`, `Nome no agendador: ${name}`,
      `Código do caso: ${item.occurrence_id}`,
      `Falhas registradas neste recorte: ${initial.observed_failures}`,
      `Limite de falhas para aviso: ${initial.failure_threshold}`,
      `Prazo máximo sem sucesso: ${Number(initial.max_success_seconds) / 60} minutos`,
      `Prazo para uma rodada sem término: ${Number(initial.max_run_seconds) / 60} minutos`, '',
      'Confira os registros do caso e da rotina antes de intervir.',
      initial.issue === 'work_overdue'
        ? 'A rotina continua ativa. Este aviso acompanha o progresso dos lotes, em vez de apenas o retorno SQL'
        : 'A rotina continua com seu agendamento normal. Este aviso trata da rodada SQL do agendador.',
      'O resultado de tarefas externas continua sob os controles próprios de cada fluxo.',
    ].join('\n'),
  };
}
