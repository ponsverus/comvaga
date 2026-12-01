const GROUPS = new Set(['servs', 'consultas', 'aulas']);

export function businessGroupContext(businessType, publicGroup, businessId) {
  const type = typeof businessType === 'string' ? businessType.trim() : '';
  return {
    key: JSON.stringify([businessId || null, type]),
    type,
    group: !type ? 'servs' : GROUPS.has(publicGroup) ? publicGroup : null,
  };
}

export function pendingBusinessGroup(context, previous = null) {
  const confirmed = previous?.key === context.key && GROUPS.has(previous.group) ? previous.group : null;
  return { key: context.key, group: context.group || confirmed,
    status: context.group ? 'ready' : 'loading', error: null };
}

export async function resolveBusinessGroup(context, request) {
  const group = context.group || await request(context.type);
  if (!GROUPS.has(group)) throw new Error('Grupo de atendimento desconhecido');
  return { key: context.key, group, status: 'ready', error: null };
}
