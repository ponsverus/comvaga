const PROFESSIONAL_STATUS_DISPLAY = {
  OPEN: { label: 'ABERTO', color: 'bg-green-500' },
  CLOSED: { label: 'FECHADO', color: 'bg-red-500' },
  BREAK: { label: 'PAUSA', color: 'bg-yellow-400' },
  PENDING: { label: 'PENDENTE', color: 'bg-yellow-400' },
  INACTIVE: { label: 'INATIVO', color: 'bg-gray-600' },
};

const UNKNOWN_PROFESSIONAL_STATUS = { label: '-', color: 'bg-gray-500' };

export function getProfessionalStatusDisplay(statusKey) {
  return Object.hasOwn(PROFESSIONAL_STATUS_DISPLAY, statusKey)
    ? PROFESSIONAL_STATUS_DISPLAY[statusKey]
    : UNKNOWN_PROFESSIONAL_STATUS;
}
