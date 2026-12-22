const PROFESSIONAL_STATUS_DISPLAY = {
  OPEN: { label: 'Aberto', color: 'bg-green-500' },
  CLOSED: { label: 'Fechado', color: 'bg-red-500' },
  BREAK: { label: 'Pausa', color: 'bg-yellow-400' },
  PENDING: { label: 'Pendente', color: 'bg-yellow-400' },
  INACTIVE: { label: 'Inativo', color: 'bg-gray-600' },
};

const UNKNOWN_PROFESSIONAL_STATUS = { label: '-', color: 'bg-gray-500' };

export function isAcceptedProfessional(professional) {
  return professional?.status === 'active' || professional?.status === 'inactive';
}

export function getProfessionalStatusDisplay(statusKey) {
  return Object.hasOwn(PROFESSIONAL_STATUS_DISPLAY, statusKey)
    ? PROFESSIONAL_STATUS_DISPLAY[statusKey]
    : UNKNOWN_PROFESSIONAL_STATUS;
}
