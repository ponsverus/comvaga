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

function normalizeProfessionalStatusKey(value) {
  return String(value || '')
    .trim()
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

export function resolveProfessionalStatusKey(professional) {
  return normalizeProfessionalStatusKey(
    professional?.status_key || professional?.status_label || professional?.status
  );
}

export function getProfessionalStatusLabel(value, fallback = 'FECHADO') {
  const key = normalizeProfessionalStatusKey(value);
  return PROFISSIONAL_STATUS_LABEL_PT[key] || fallback;
}

export function getProfessionalStatusDotClass(value) {
  const key = normalizeProfessionalStatusKey(value);
  return PROFISSIONAL_STATUS_DOT_CLASS[key] || 'bg-gray-500';
}
