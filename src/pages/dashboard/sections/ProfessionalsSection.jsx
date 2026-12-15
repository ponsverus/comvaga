import React from 'react';
import { Clock, Plus } from 'lucide-react';
import {
  getAvailabilityForDay,
  getWeekSummary,
  normalizeProfessionalAvailability,
} from '../../../entities/professional/availability';
import { getProfessionalStatusDisplay } from '../../../entities/professional/professionalStatus';

function buildProfessionalForm(p) {
  return {
    name: p.name || '',
    occupation: p.occupation || '',
    years_experience: String(p.years_experience ?? ''),
    availability: normalizeProfessionalAvailability(p),
  };
}

export default function ProfessionalsSection({
  isOwner,
  ownerIsRegisteredAsProfessional,
  registerOwnerAsProfessional,
  submittingAdminProf,
  professionals,
  partnerProfessional,
  services,
  servicesCountByProfessional,
  showServiceCounts = true,
  counterPlural,
  todayDow,
  approvePartner,
  deleteProfessional,
  toggleStatusProfessional,
  setEditingProfessionalId,
  setFormProfessional,
  setShowEditProfessional,
}) {
  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <h2 className="uppercase text-2xl font-normal">Profissionais</h2>
        {isOwner && !ownerIsRegisteredAsProfessional && (
          <button
            onClick={registerOwnerAsProfessional}
            disabled={submittingAdminProf}
            className={`flex items-center gap-2 px-4 py-2 rounded-button text-sm font-normal uppercase border transition-all ${submittingAdminProf ? 'bg-gray-900 border-gray-800 text-gray-600 cursor-not-allowed' : 'bg-primary/10 hover:bg-primary/20 border-primary/30 text-primary'}`}
          >
            <Plus className="w-4 h-4" />
            {submittingAdminProf ? 'Cadastrando...' : 'Me cadastrar'}
          </button>
        )}
      </div>

      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4 items-start">
        {professionals.map((p) => {
          const isPending = p.status === 'pending';
          const isInactive = p.status === 'inactive';
          const isActive = p.status === 'active';
          const { label: statusLabel, color: statusColor } = getProfessionalStatusDisplay(p.status_key);
          const isSelf = partnerProfessional?.id === p.id;
          const servicesCount = servicesCountByProfessional?.get?.(p.id) ?? p.total_services ?? services.filter((s) => s.professional_id === p.id).length;
          const availability = normalizeProfessionalAvailability(p);
          const todayAvailability = getAvailabilityForDay(availability, todayDow);
          const breakStart = todayAvailability?.break_start_time ? String(todayAvailability.break_start_time).slice(0, 5) : null;
          const breakEnd = todayAvailability?.break_end_time ? String(todayAvailability.break_end_time).slice(0, 5) : null;
          const breakTimeText = breakStart && breakEnd ? `${breakStart} - ${breakEnd}` : 'Sem pausa';
          const breakText = breakStart && breakEnd ? `Pausa ${breakTimeText}` : breakTimeText;
          const openEditor = () => {
            setEditingProfessionalId(p.id);
            setFormProfessional(buildProfessionalForm(p));
            setShowEditProfessional(true);
          };

          return (
            <div key={p.id} className={`relative bg-dark-200 border rounded-custom p-5 ${isPending ? 'border-yellow-500/40' : isSelf ? 'border-primary/30' : 'border-gray-800'}`}>
              {isPending && (
                <div className="absolute top-3 right-3 text-[10px] px-3 py-1 rounded-full bg-yellow-500/10 border border-yellow-500/30 text-yellow-300 font-normal uppercase">Aguardando</div>
              )}
              {!isPending && isInactive && (
                <span className="absolute top-3 right-3 text-[10px] px-3 py-1 rounded-full bg-red-500/10 border border-red-500/20 text-red-300 font-normal uppercase">Inativo</span>
              )}

              <div className="flex items-start gap-3 mb-3">
                <div className="w-12 h-12 bg-gradient-to-br from-primary to-yellow-600 rounded-custom flex items-center justify-center font-normal text-xl shrink-0">{p.name?.[0] || 'P'}</div>
                <div className="flex-1 min-w-0">
                  <h3 className="font-normal pr-24 uppercase">{p.name}</h3>
                  {!isInactive && (
                    <div className="flex items-center gap-2 mt-1">
                      <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${statusColor}`} />
                      <span className={`text-xs uppercase ${isPending ? 'text-yellow-400' : 'text-gray-400'}`}>{statusLabel}</span>
                    </div>
                  )}
                  {p.occupation && <p className="text-xs text-gray-500 mt-1">{p.occupation}</p>}
                  {!isPending && p.years_experience != null && (
                    <p className="uppercase text-xs text-gray-500 mt-1">{p.years_experience} Anos de experiência</p>
                  )}
                </div>
              </div>

              {!isPending && (
                <>
                  {showServiceCounts && <div className="text-sm text-gray-400 mb-3">{servicesCount} {counterPlural}</div>}
                  {todayDow != null && (
                    <div className="text-xs text-gray-500 mb-3 uppercase">
                      <Clock className="w-4 h-4 inline mr-1" />{breakText}
                    </div>
                  )}
                  <div className="text-xs text-gray-500 mb-1">
                    {getWeekSummary(availability, todayDow).map((day, idx, arr) => {
                      const item = day.item;
                      const is_active = day.is_active;
                      const isToday = day.highlighted;
                      const cl = isToday
                        ? 'text-yellow-300'
                        : is_active
                          ? 'text-gray-400'
                          : 'text-gray-600';
                      const text = item
                        ? `${day.label}${isToday && is_active ? ` • ${String(item.start_time || '08:00').slice(0, 5)} - ${String(item.end_time || '18:00').slice(0, 5)}` : ''}`
                        : day.label;
                      return (
                        <React.Fragment key={day.value}>
                          <span className={cl}>{text}</span>
                          {idx < arr.length - 1 && <span className="mx-1 text-gray-700">•</span>}
                        </React.Fragment>
                      );
                    })}
                  </div>
                </>
              )}

              {isPending && isOwner && (
                <div className="flex gap-2 mt-4">
                  <button onClick={() => approvePartner(p)} className="flex-1 py-2 bg-green-500/20 hover:bg-green-500/30 border border-green-500/50 text-green-400 rounded-button text-sm font-normal uppercase">Aprovar</button>
                  <button onClick={() => deleteProfessional(p)} className="flex-1 py-2 bg-red-500/10 border border-red-500/30 text-red-300 rounded-button text-sm font-normal uppercase">Excluir</button>
                </div>
              )}

              {!isPending && (isSelf || isOwner) && (
                <>
                  {isOwner ? (
                    <div className="space-y-2 mt-2">
                      <div className="flex gap-2">
                        <button onClick={() => toggleStatusProfessional(p)} className={`flex-1 py-2 rounded-button text-sm border font-normal uppercase ${isActive ? 'bg-yellow-500/10 border-yellow-500/30 text-yellow-300' : 'bg-green-500/10 border-green-500/30 text-green-300'}`}>
                          {isActive ? 'Inativar' : 'Ativar'}
                        </button>
                        <button onClick={() => deleteProfessional(p)} className="flex-1 py-2 bg-red-500/10 border border-red-500/30 text-red-300 rounded-button text-sm font-normal uppercase">Excluir</button>
                      </div>
                      <button onClick={openEditor} className="w-full py-2 bg-blue-500/20 border border-blue-500/50 text-blue-400 rounded-button text-sm font-normal uppercase">Editar</button>
                    </div>
                  ) : isSelf ? (
                    <button onClick={openEditor} className="w-full py-2 bg-blue-500/20 border border-blue-500/50 text-blue-400 rounded-button text-sm font-normal uppercase">Editar</button>
                  ) : null}
                </>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
