const GROUPS = new Map([
  ['services', 'services'],
  ['consultations', 'consultations'],
  ['classes', 'classes'],
  // Older public page snapshots and the previous database version use these codes.
  ['servs', 'services'],
  ['consultas', 'consultations'],
  ['aulas', 'classes'],
]);

export function normalizeBusinessGroup(group) {
  return GROUPS.get(group) ?? null;
}

export function businessGroupContext(businessType, publicGroup, businessId) {
  const type = typeof businessType === 'string' ? businessType.trim() : '';
  return {
    key: JSON.stringify([businessId || null, type]),
    type,
    group: !type ? 'services' : normalizeBusinessGroup(publicGroup),
  };
}

export function pendingBusinessGroup(context, previous = null) {
  const confirmed = previous?.key === context.key ? normalizeBusinessGroup(previous.group) : null;
  return { key: context.key, group: context.group || confirmed,
    status: context.group ? 'ready' : 'loading', error: null };
}

export async function resolveBusinessGroup(context, request) {
  const group = context.group || normalizeBusinessGroup(await request(context.type));
  if (!group) throw new Error('Grupo de atendimento desconhecido');
  return { key: context.key, group, status: 'ready', error: null };
}
