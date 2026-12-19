import { useId } from 'react';
import ModalDialog from '../../../shared/ui/ModalDialog';
import { X } from 'lucide-react';
import ProfessionalSelect from './ProfessionalSelect';

function ServiceFieldRow({ label, children, hint, last = false }) {
  return (
    <div className={`flex items-start gap-3 px-8 py-3 ${last ? '' : 'border-b border-gray-800'}`}>
      <span className="w-[86px] shrink-0 py-2 text-[14px] leading-5 text-gray-500 uppercase">{label}</span>
      <div className="min-w-0 flex-1">
        {children}
        {hint ? <p className="mt-1 text-[11px] text-gray-500">{hint}</p> : null}
      </div>
    </div>
  );
}

function ServiceSplitRow({ children, last = false }) {
  return (
    <div className={`grid grid-cols-2 ${last ? '' : 'border-b border-gray-800'}`}>
      {children}
    </div>
  );
}

function ServiceSplitField({ label, children, divider = false }) {
  return (
    <div className={`flex items-start gap-3 px-8 py-3 ${divider ? 'border-r border-gray-800' : ''}`}>
      <span className="w-[58px] shrink-0 py-2 text-[14px] leading-5 text-gray-500 uppercase">{label}</span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

const serviceInputClass = 'w-full bg-transparent px-0 py-2 text-[14px] text-white placeholder-gray-600 outline-none focus:text-white';

export default function ServiceModal({
  show,
  editingServiceId,
  modalNewLabel,
  modalEditLabel,
  formService,
  setFormService,
  partnerProfessional,
  professionals,
  submittingService,
  onClose,
  onSubmit,
}) {
  const titleId = useId();
  if (!show) return null;

  const availableProfessionals = partnerProfessional
    ? professionals.filter((p) => p.id === partnerProfessional.id)
    : professionals;

  return (
    <ModalDialog open={show} onDismiss={() => { if (!submittingService) onClose(); }} labelledBy={titleId} overlayClassName="bg-black/90">
      <div className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-custom border border-gray-800 bg-dark-100">
        <div className="flex items-center justify-between border-b border-gray-800 px-8 py-6">
          <h3 id={titleId} className="text-2xl font-normal uppercase">{editingServiceId ? modalEditLabel : modalNewLabel}</h3>
          <button type="button" onClick={onClose} disabled={submittingService} aria-label="Fechar" className="text-gray-400 hover:text-white disabled:opacity-50">
            <X className="h-6 w-6" />
          </button>
        </div>

        <form onSubmit={onSubmit}>
          <ServiceFieldRow label="Profissional">
            <ProfessionalSelect
              value={formService.professional_id}
              onChange={(id) => setFormService({ ...formService, professional_id: id })}
              professionals={availableProfessionals}
              placeholder="Selecione"
              activeOnly={true}
              buttonClassName="w-full flex items-center gap-3 bg-transparent px-0 py-2 text-sm font-normal transition-colors focus:outline-none"
            />
          </ServiceFieldRow>

          <ServiceFieldRow label="Nome">
            <input
              type="text"
              value={formService.name}
              onChange={(e) => setFormService({ ...formService, name: e.target.value })}
              className={`placeholder:uppercase ${serviceInputClass} uppercase`}
              aria-required="true"
              placeholder="Ex: corte, blindagem"
            />
          </ServiceFieldRow>

          <ServiceSplitRow>
            <ServiceSplitField label="Tempo" divider>
              <input
                type="number"
                step="any"
                value={formService.duration_minutes}
                onChange={(e) => setFormService({ ...formService, duration_minutes: e.target.value })}
                className={`placeholder:uppercase ${serviceInputClass}`}
                required
                placeholder="Min"
              />
            </ServiceSplitField>

            <ServiceSplitField label="Valor">
              <input
                type="number"
                step="0.01"
                value={formService.price}
                onChange={(e) => setFormService({ ...formService, price: e.target.value })}
                className={serviceInputClass}
                required
                placeholder="$"
              />
            </ServiceSplitField>
          </ServiceSplitRow>

          <ServiceFieldRow label="Oferta">
            <input
              type="number"
              step="0.01"
              value={formService.offer_price}
              onChange={(e) => setFormService({ ...formService, offer_price: e.target.value })}
              className={`placeholder:uppercase ${serviceInputClass}`}
              placeholder="Opcional"
            />
          </ServiceFieldRow>

          <div className="flex items-center gap-3 border-t border-gray-800 px-8 py-6">
            <button
              type="button"
              onClick={onClose}
              disabled={submittingService}
              className="flex-1 rounded-button border border-red-500/30 py-3 text-[12px] font-normal uppercase text-red-400 disabled:opacity-50"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={submittingService}
              className={`flex-1 rounded-button border border-primary/30 py-3 text-[12px] font-normal uppercase text-primary hover:border-primary ${submittingService ? 'cursor-not-allowed opacity-60' : ''}`}
            >
              {submittingService ? 'Salvando...' : 'Salvar'}
            </button>
          </div>
        </form>
      </div>
    </ModalDialog>
  );
}
