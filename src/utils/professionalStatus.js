export const PROFISSIONAL_STATUS_DOT_CLASS = {
  OPEN: 'bg-green-500',
  CLOSED: 'bg-red-500',
  BREAK: 'bg-yellow-400',
  PENDING: 'bg-yellow-400',
  INACTIVE: 'bg-gray-600',
};

const PROFISSIONAL_STATUS_LABEL_PT = {
  OPEN: 'ABERTO',
  CLOSED: 'FECHADO',
  BREAK: 'PAUSA',
  PENDING: 'PENDENTE',
  INACTIVE: 'INATIVO',
};

function normalizeProfissionalStatusKey(value) {
  return String(value || '')
    .trim()
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

export function resolveProfissionalStatusKey(profissional) {
  return normalizeProfissionalStatusKey(
    profissional?.status_key || profissional?.status_label || profissional?.status
  );
}

export function getProfissionalStatusLabel(value, fallback = 'FECHADO') {
  const key = normalizeProfissionalStatusKey(value);
  return PROFISSIONAL_STATUS_LABEL_PT[key] || fallback;
}

export function getProfissionalStatusDotClass(value) {
  const key = normalizeProfissionalStatusKey(value);
  return PROFISSIONAL_STATUS_DOT_CLASS[key] || 'bg-gray-500';
}
