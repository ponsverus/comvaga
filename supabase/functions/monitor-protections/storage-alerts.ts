type Occurrence = { rule_code: string; occurrence_id: string; evidence: Record<string, unknown> };

export function buildStorageDeleteAlert(item: Occurrence): { subject: string; text: string } | null {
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
