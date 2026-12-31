type Occurrence = { rule_code: string; occurrence_id: string; evidence: Record<string, unknown> };

const ID = /^[0-9a-f-]{36}$/i;
function unconfirmedFile(item: Occurrence): { subject: string; text: string } {
  const initial = item.evidence.initial as Record<string, unknown> | undefined;
  if (!initial || typeof initial.queue_id !== 'string' || !ID.test(initial.queue_id)
    || !['logos', 'avatars', 'galleries'].includes(String(initial.bucket))
    || !Number.isInteger(initial.uncertain_count) || Number(initial.uncertain_count) < 2) {
    throw new Error('invalid_storage_uncertainty_context');
  }
  return {
    subject: '[Comvaga] Arquivo com limpeza sem resultado confirmado',
    text: [
      'Um arquivo teve pelo menos duas tentativas com resultado incerto.',
      'Isso difere de dois erros confirmados ao apagar o arquivo.',
      'As tentativas automáticas continuam. Confira os registros antes de intervir.',
      'Preserve o arquivo se ele estiver em uso.', '',
      `Código do caso: ${item.occurrence_id}`, `Item da fila: ${initial.queue_id}`,
      `Bucket: ${initial.bucket}`, `Resultados incertos registrados: ${initial.uncertain_count}`,
    ].join('\n'),
  };
}
function unhealthyWorker(item: Occurrence): { subject: string; text: string } {
  const initial = item.evidence.initial as Record<string, unknown> | undefined;
  if (!initial || !Number.isInteger(initial.bad_count) || Number(initial.bad_count) < 2
    || !Array.isArray(initial.samples) || initial.samples.length !== 2) throw new Error('invalid_storage_worker_context');
  const reasons: Record<string, string> = {
    worker_failed: 'Trabalhador registrou erro', http_rejected: 'Chamada HTTP recusada',
    worker_unconfirmed: 'Trabalhador sem término comprovado',
  };
  const lines = initial.samples.map((sample, i) => {
    const date = new Date(sample.at);
    if (typeof sample.run_id !== 'string' || !ID.test(sample.run_id) || !reasons[sample.reason]
      || !Number.isFinite(date.getTime())) throw new Error('invalid_storage_worker_sample');
    return `Rodada ${i + 1}: ${sample.run_id} — ${reasons[sample.reason]} — `
      + new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'medium' }).format(date);
  });
  return {
    subject: '[Comvaga] Rotina de limpeza precisa de conferência',
    text: [
      'A limpeza de arquivos teve pelo menos duas rodadas sem sucesso comprovado.',
      'O problema pode estar no disparo ou no trabalhador. Arquivos apenas aguardando ficam fora desse critério.',
      'A rotina continua com seu agendamento normal.',
      'Confira os registros do caso e as credenciais antes de repetir qualquer medida.', '',
      `Código do caso: ${item.occurrence_id}`, ...lines,
    ].join('\n'),
  };
}

export function buildStorageDeleteAlert(item: Occurrence): { subject: string; text: string } | null {
  if (item.rule_code === 'storage_provider_throttled') {
    const { queue_id, bucket, pauses } = item.evidence;
    if (typeof queue_id !== 'string' || !ID.test(queue_id) || !['logos', 'avatars', 'galleries'].includes(String(bucket))
      || !Array.isArray(pauses) || pauses.length !== 2) throw new Error('invalid_storage_pause_context');
    return { subject: '[Comvaga] Storage adiou a limpeza por limite do provedor', text: [
      'O Storage recusou pelo menos duas tentativas por limite temporario do provedor.',
      'O prazo de espera informado pelo provedor foi preservado. O item segue na fila para nova tentativa.',
      'Essas respostas diferem de falhas comprovadas ao apagar o arquivo.',
      'Confira os registros e os limites do Storage antes de intervir.', '',
      `Codigo do caso: ${item.occurrence_id}`, `Item da fila: ${queue_id}`, `Bucket: ${bucket}`,
    ].join('\n') };
  }
  if (item.rule_code === 'storage_delete_unconfirmed') return unconfirmedFile(item);
  if (item.rule_code === 'storage_worker_unhealthy') return unhealthyWorker(item);
  if (item.rule_code !== 'storage_delete_failed') return null;
  const { queue_id: id, bucket, failures } = item.evidence;
  if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)
    || !['logos', 'avatars', 'galleries'].includes(String(bucket)) || !Array.isArray(failures) || failures.length !== 2) {
    throw new Error('invalid_storage_alert_context');
  }
  const lines = failures.map((failure, i) => {
    const date = new Date(failure.at);
    if (!Number.isFinite(date.getTime()) || !Number.isInteger(failure.http_status)
      || failure.http_status < 400 || failure.http_status > 599) throw new Error('invalid_storage_alert_failure');
    return `Erro ${i + 1}: HTTP ${failure.http_status}, em ` + new Intl.DateTimeFormat('pt-BR', {
      timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'medium',
    }).format(date);
  });
  return {
    subject: '[Comvaga] Arquivo com duas falhas na limpeza',
    text: [
      'Um arquivo teve duas tentativas de limpeza com erro confirmado.',
      'As tentativas automáticas desse item foram pausadas.', '',
      'Confira o registro indicado abaixo. Preserve o arquivo se ele ainda estiver em uso.', '',
      `Código do caso: ${item.occurrence_id}`, `Item da fila: ${id}`, `Bucket: ${bucket}`, ...lines,
    ].join('\n'),
  };
}
