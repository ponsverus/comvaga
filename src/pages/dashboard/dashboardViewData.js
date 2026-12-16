import { ptBR } from '../../feedback/messages/ptBR.js';
import { compareAppointmentDateTimeDesc } from './rules/appointmentRules';

export function groupAppointmentsByProfessional(appointments, professionals, partnerProfessionalId) {
  const visibleAppointments = partnerProfessionalId
    ? appointments.filter((appointment) => appointment.professional_id === partnerProfessionalId)
    : appointments;

  const groups = new Map();
  for (const appointment of visibleAppointments) {
    const pid = appointment.professional_id || appointment.professionals?.id || 'sem-prof';
    if (!groups.has(pid)) {
      groups.set(pid, { pid, name: appointment.professionals?.name || 'Profissional', items: [] });
    }
    groups.get(pid).items.push(appointment);
  }

  const order = new Map((professionals || []).map((professional, index) => [professional.id, index]));
  for (const group of groups.values()) group.items.sort(compareAppointmentDateTimeDesc);
  return [...groups.values()].sort((a, b) => (order.get(a.pid) ?? 9999) - (order.get(b.pid) ?? 9999));
}

export function groupServicesByProfessional(professionals, services) {
  const groups = new Map(professionals.map((professional) => [professional.id, []]));
  for (const service of services) {
    if (!groups.has(service.professional_id)) groups.set(service.professional_id, []);
    groups.get(service.professional_id).push(service);
  }
  return groups;
}

export function countServicesByProfessional(professionals, pagesByProfessional, servicesByProfessional) {
  const counts = new Map();
  for (const { id } of professionals) {
    const total = Number(pagesByProfessional?.[id]?.totalCount);
    counts.set(id, Number.isFinite(total) ? total : (servicesByProfessional.get(id) || []).length);
  }
  return counts;
}

export function getProfessionalRevenue(rows, { includePeriodStats = false } = {}) {
  if (!Array.isArray(rows)) return [];
  const revenue = [];
  for (const row of rows) {
    if (!row) continue;
    const name = String(row.name ?? '').trim();
    if (!name) continue;
    const amount = Number(row.revenue ?? row.amount ?? 0);
    const entry = [name, Number.isFinite(amount) ? amount : 0];
    if (includePeriodStats) {
      entry.push(Number(row.completed || 0), row.delta_percent == null ? null : Number(row.delta_percent));
    }
    revenue.push(entry);
  }
  return revenue.sort((a, b) => b[1] - a[1]);
}

export const getBizLabel = (group, key) =>
  ptBR?.dashboard?.business?.[key]?.[group] ?? '';
