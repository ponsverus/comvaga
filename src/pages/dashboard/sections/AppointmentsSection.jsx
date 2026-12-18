import { formatDateBR } from '../../../shared/lib/date/formatDateBR';
import { useMemo } from 'react';
import { bookingTime, useBookingDeadline } from '../../../features/appointments/useBookingDeadline';
import { formatPhoneForWhatsAppLink } from '../../../shared/lib/phone';
import { formatMoneyBR, getAppointmentPrice } from '../../../shared/lib/money';
import { computeStatusFromDb, getAppointmentDate, getAppointmentStartTime, isCancelStatus, isDoneStatus } from '../rules/appointmentRules';

function formatReminderTime(value) {
  const [hourRaw, minuteRaw] = String(value || '').split(':');
  const hour = Number(hourRaw);
  const minute = Number(minuteRaw);
  if (!Number.isFinite(hour) || !Number.isFinite(minute)) return value || 'o horário marcado';
  return `${hour}h${String(minute).padStart(2, '0')}`;
}

function buildReminderHref(appointment, businessName) {
  const phone = formatPhoneForWhatsAppLink(appointment?.client?.phone);
  if (!phone) return '';

  const clientName = appointment?.client?.name || '';
  const availability = formatReminderTime(getAppointmentStartTime(appointment));
  const professionalName = appointment?.professionals?.name || 'nosso profissional';
  const prefix = businessName ? `Aqui é da ${businessName}. ` : '';
  const cumprimento = clientName ? `Olá, ${clientName}! ` : 'Olá! ';
  const message = `${cumprimento}${prefix}Estamos passando para lembrar que seu agendamento é hoje, às ${availability}, com ${professionalName}.`;

  return `https://wa.me/${phone}?text=${encodeURIComponent(message)}`;
}

export default function AppointmentsSection({
  appointmentsByProfessional,
  today,
  serverNow,
  canSendReminder = false,
  businessName = '',
  confirmAppointment,
  cancelAppointment,
  hasMore,
  loadingMore,
  onLoadMore,
}) {
  const deadlines = useMemo(() => appointmentsByProfessional.flatMap(({ items }) => items
    .filter(({ status }) => status === 'scheduled')
    .flatMap(({ date, start_time, end_time }) => [
      bookingTime(date, start_time),
      bookingTime(date, end_time),
    ])), [appointmentsByProfessional]);
  const reachedDeadline = useBookingDeadline(serverNow, deadlines);

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <h2 className="uppercase text-2xl font-normal">Agendamentos</h2>
      </div>
      {appointmentsByProfessional.length > 0 ? (
        <div className="space-y-8">
          {appointmentsByProfessional.map(group => (
            <div key={group.pid} className="space-y-4">
              <div className="text-sm text-gray-400 uppercase tracking-wide">{group.name}</div>
              <div className="space-y-4">
                {group.items.map(a => {
                  const dataA = getAppointmentDate(a);
                  const isFuture = dataA > String(today || '');
                  const isToday = dataA === String(today || '');
                  const st = computeStatusFromDb(a);
                  const isCancel = isCancelStatus(st);
                  const isDone = isDoneStatus(st);
                  const actualPrice = getAppointmentPrice(a);
                  const start = bookingTime(dataA, a.start_time);
                  const end = bookingTime(dataA, a.end_time);
                  const canAct = st === 'scheduled' && reachedDeadline !== null;
                  const canCancel = canAct && reachedDeadline < end;
                  const canComplete = canAct && reachedDeadline >= start;
                  const canShowReminder = canSendReminder && isToday && canAct && reachedDeadline < start;
                  const actionCount = Number(canCancel) + Number(canComplete) + Number(canShowReminder);
                  const reminderHref = canShowReminder ? buildReminderHref(a, businessName) : '';
                  return (
                    <div key={a.id} className="bg-dark-200 border border-gray-800 rounded-custom p-4">
                      <div className="flex items-start justify-between gap-2 mb-1">
                        <p className="text-base font-normal text-white truncate uppercase">{a.client?.name || '—'}</p>
                        <div className="shrink-0">
                          {isCancel ? <div className="uppercase px-3 py-1 rounded-button text-sm bg-red-500/20 text-red-300">Cancelado</div>
                            : isDone ? <div className="uppercase px-3 py-1 rounded-button text-sm bg-green-500/20 text-green-400">Concluído</div>
                            : isFuture ? <div className="uppercase px-3 py-1 rounded-button text-sm bg-yellow-500/20 text-yellow-300">Futuro</div>
                            : <div className="uppercase px-3 py-1 rounded-button text-sm bg-blue-500/20 text-blue-400">Agendado</div>}
                        </div>
                      </div>
                      <p className="text-sm text-gray-500 truncate mb-0.5 uppercase">Prof: {a.professionals?.name || '—'}</p>
                      <p className="text-sm text-primary truncate mb-3">{a.services?.name || '—'}</p>
                      <div className="grid grid-cols-3 gap-4 mb-4">
                        <div><div className="uppercase text-sm text-gray-500">Data</div><div className="text-sm">{formatDateBR(getAppointmentDate(a), 'Selecionar')}</div></div>
                        <div><div className="uppercase text-sm text-gray-500">Horário</div><div className="text-sm">{getAppointmentStartTime(a)}</div></div>
                        <div><div className="uppercase text-sm text-gray-500">Valor</div><div className="text-sm">R$ {formatMoneyBR(actualPrice)}</div></div>
                      </div>
                      {actionCount > 0 && (
                          <div className={`grid grid-cols-1 ${actionCount === 2 ? 'sm:grid-cols-2' : ''} gap-2`}>
                            {canCancel && <button onClick={() => cancelAppointment(a)} className="w-full sm:order-last py-2 bg-red-500/20 hover:bg-red-500/30 border border-red-500/50 text-red-300 rounded-button text-sm font-normal uppercase">Cancelar</button>}
                            {canShowReminder ? (
                              reminderHref ? (
                                <a
                                  href={reminderHref}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex w-full items-center justify-center gap-2 py-2 bg-primary/20 hover:bg-primary/30 border border-primary/50 text-primary rounded-button text-sm font-normal uppercase"
                                >
                                  Lembrar cliente
                                </a>
                              ) : (
                                <button
                                  type="button"
                                  disabled
                                  className="inline-flex w-full items-center justify-center gap-2 py-2 bg-gray-700/20 border border-gray-700 text-gray-500 rounded-button text-sm font-normal uppercase cursor-not-allowed"
                                >
                                  Sem WhatsApp
                                </button>
                              )
                            ) : null}
                            {canComplete && <button onClick={() => confirmAppointment(a)} className="w-full sm:order-first py-2 bg-green-500/20 hover:bg-green-500/30 border border-green-500/50 text-green-400 rounded-button text-sm font-normal uppercase">Confirmar atendimento</button>}
                          </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
          {hasMore ? (
            <div className="pt-2">
              <button
                type="button"
                onClick={onLoadMore}
                disabled={loadingMore}
                className="mt-2 w-full py-3 bg-primary/20 hover:bg-primary/30 border border-primary/50 text-primary rounded-button text-sm transition-all uppercase disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {loadingMore ? 'Carregando...' : 'Carregar mais'}
              </button>
            </div>
          ) : null}
        </div>
      ) : <p className="text-red-500 text-center py-12">:(</p>}
    </div>
  );
}
