import { useId } from 'react';
import ModalDialog from '../../../shared/ui/ModalDialog';
import { X } from 'lucide-react';
import TimePicker from './TimePicker';
import { DEFAULT_PROFESSIONAL_AVAILABILITY } from '../../../entities/professional/availability';
import { toUpperClean } from '../rules/formValues';

function ProfessionalFieldRow({ label, children, last = false }) {
  return (
    <div className={`flex items-start gap-3 px-8 py-3 ${last ? '' : 'border-b border-gray-800'}`}>
      <span className="w-[86px] shrink-0 py-2 text-[14px] leading-5 text-gray-500 uppercase">{label}</span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

function TimeCell({ label, children }) {
  return (
    <div className="min-w-0">
      <div className="mb-1 text-[11px] uppercase text-gray-600">{label}</div>
      {children}
    </div>
  );
}

const professionalInputClass = 'w-full bg-transparent px-0 py-2 text-[14px] text-white placeholder-gray-600 outline-none focus:text-white';
const timePickerClass = 'w-full flex items-center justify-between gap-2 bg-transparent px-0 py-1 text-sm font-normal text-white transition-colors focus:outline-none';

export default function ProfessionalModal({
  show,
  formProfessional,
  setFormProfessional,
  weekdays,
  submittingProfessional,
  onClose,
  onSubmit,
}) {
  const titleId = useId();
  if (!show) return null;

  const availability = Array.isArray(formProfessional.availability) && formProfessional.availability.length === 7
    ? formProfessional.availability
    : DEFAULT_PROFESSIONAL_AVAILABILITY;
  const activeCount = availability.filter((h) => h.is_active !== false).length;
  const updateAvailability = (dayOfWeek, patch) => {
    setFormProfessional({
      ...formProfessional,
      availability: availability.map((h) => (h.day_of_week === dayOfWeek ? { ...h, ...patch } : h)),
    });
  };

  return (
    <ModalDialog open={show} onDismiss={() => { if (!submittingProfessional) onClose(); }} labelledBy={titleId} overlayClassName="bg-black/90">
      <div className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-custom border border-gray-800 bg-dark-100">
        <div className="flex items-center justify-between border-b border-gray-800 px-8 py-6">
          <h3 id={titleId} className="uppercase text-2xl font-normal">Editar profissional</h3>
          <button type="button" onClick={onClose} disabled={submittingProfessional} aria-label="Fechar" className="text-gray-400 hover:text-white disabled:opacity-50">
            <X className="h-6 w-6" />
          </button>
        </div>

        <form onSubmit={onSubmit}>
          <ProfessionalFieldRow label="Nome">
            <input
              type="text"
              value={formProfessional.name}
              onChange={(e) => setFormProfessional({ ...formProfessional, name: e.target.value })}
              className={`${professionalInputClass} uppercase`}
              required
            />
          </ProfessionalFieldRow>

          <ProfessionalFieldRow label="Profiss.">
            <input
              type="text"
              value={formProfessional.occupation}
              onChange={(e) => setFormProfessional({ ...formProfessional, occupation: toUpperClean(e.target.value) })}
              className={`placeholder:uppercase ${professionalInputClass}`}
              placeholder="Ex: barbeiro, manicure..."
            />
          </ProfessionalFieldRow>

          <ProfessionalFieldRow label="Tempo">
            <input
              type="number"
              value={formProfessional.years_experience}
              onChange={(e) => setFormProfessional({ ...formProfessional, years_experience: e.target.value })}
              className={`placeholder:uppercase ${professionalInputClass}`}
              placeholder="Anos de experiência"
            />
          </ProfessionalFieldRow>

          <div className="border-y border-gray-800">
            {weekdays.map((d, index) => {
              const item = availability.find((h) => h.day_of_week === d.value) || DEFAULT_PROFESSIONAL_AVAILABILITY[d.value];
              const is_active = item.is_active !== false;
              const disableToggle = is_active && activeCount <= 1;

              return (
                <div key={d.value} className={`px-8 py-4 ${index === weekdays.length - 1 ? '' : 'border-b border-gray-800'}`}>
                  <div className="mb-3 flex items-center gap-3">
                    <button
                      type="button"
                      disabled={disableToggle}
                      onClick={() => updateAvailability(d.value, { is_active: !is_active })}
                      className={`h-8 w-14 shrink-0 rounded-full border text-[11px] font-normal transition-all disabled:cursor-not-allowed disabled:opacity-60 ${is_active ? 'border-primary/40 bg-primary/15 text-primary' : 'border-gray-800 bg-transparent text-gray-500'}`}
                    >
                      {d.label}
                    </button>
                    <div aria-hidden="true" className={`min-w-0 flex-1 border-t-2 border-dotted ${is_active ? 'border-primary' : 'border-gray-600'}`} />
                    <span className={`text-[11px] uppercase ${is_active ? 'text-primary' : 'text-gray-600'}`}>{is_active ? 'Aberto' : 'Fechado'}</span>
                  </div>

                  <div className={is_active ? 'space-y-4' : 'pointer-events-none space-y-4 opacity-35'}>
                    <div className="grid grid-cols-2 gap-4">
                      <TimeCell label="Abre">
                        <TimePicker
                          value={item.start_time}
                          onChange={(v) => updateAvailability(d.value, { start_time: v })}
                          triggerClassName={timePickerClass}
                        />
                      </TimeCell>
                      <TimeCell label="Fecha">
                        <TimePicker
                          value={item.end_time}
                          onChange={(v) => updateAvailability(d.value, { end_time: v })}
                          triggerClassName={timePickerClass}
                        />
                      </TimeCell>
                    </div>
                    <div className="grid grid-cols-2 gap-4">
                      <TimeCell label="Pausa início">
                        <TimePicker
                          value={item.break_start_time || ''}
                          onChange={(v) => updateAvailability(d.value, { break_start_time: v })}
                          triggerClassName={timePickerClass}
                        />
                      </TimeCell>
                      <TimeCell label="Pausa fim">
                        <TimePicker
                          value={item.break_end_time || ''}
                          onChange={(v) => updateAvailability(d.value, { break_end_time: v })}
                          triggerClassName={timePickerClass}
                        />
                      </TimeCell>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="flex items-center gap-3 border-t border-gray-800 px-8 py-6">
            <button
              type="button"
              onClick={onClose}
              disabled={submittingProfessional}
              className="flex-1 rounded-button border border-red-500/30 py-3 text-[12px] font-normal uppercase text-red-400 disabled:opacity-50"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={submittingProfessional}
              className={`flex-1 rounded-button border border-primary/30 py-3 text-[12px] font-normal uppercase text-primary hover:border-primary ${submittingProfessional ? 'cursor-not-allowed opacity-60' : ''}`}
            >
              {submittingProfessional ? 'Salvando...' : 'Salvar'}
            </button>
          </div>
        </form>
      </div>
    </ModalDialog>
  );
}
