import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { formatMoneyBR, getEffectiveServicePrice } from '../../../shared/lib/money';
import { SERVICES_PAGE_SIZE } from '../../../entities/service/servicePages';
import { EMPTY_SERVICE_FORM } from '../rules/formValues';

function ProfessionalServicesBlock({
  professional,
  serviceItems,
  pageState,
  onLoadPage,
  onLoadPageError,
  counterSingular,
  counterPlural,
  emptyListMsg,
  checkProfessionalAccess,
  deleteService,
  toggleStatusService,
  setEditingServiceId,
  setFormService,
  setShowNewService,
}) {
  const [page, setPage] = useState(0);
  const activeRef = useRef(false);
  useEffect(() => {
    activeRef.current = true;
    return () => { activeRef.current = false; };
  }, []);
  const totalCount = Number.isFinite(Number(pageState?.totalCount)) ? Number(pageState.totalCount) : serviceItems.length;
  const pageCount = Math.max(1, Math.ceil(totalCount / SERVICES_PAGE_SIZE));
  const currentPage = Math.min(page, pageCount - 1);
  const loadingPage = pageState?.loadingPage ?? null;

  const [previousSource, setPreviousSource] = useState({
    professionalId: professional.id,
    version: pageState?.version,
  });
  if (previousSource.professionalId !== professional.id || previousSource.version !== pageState?.version) {
    setPreviousSource({ professionalId: professional.id, version: pageState?.version });
    setPage(0);
  } else if (page !== currentPage) {
    setPage(currentPage);
  }

  const visibleServices = useMemo(() => {
    const pages = pageState?.pages || {};
    if (Object.prototype.hasOwnProperty.call(pages, currentPage)) return pages[currentPage] || [];
    const start = currentPage * SERVICES_PAGE_SIZE;
    return serviceItems.slice(start, start + SERVICES_PAGE_SIZE);
  }, [currentPage, serviceItems, pageState?.pages]);

  const goToPage = async (targetPage) => {
    const nextPage = Math.max(0, Math.min(targetPage, pageCount - 1));
    if (nextPage === currentPage || loadingPage !== null) return;
    const pages = pageState?.pages || {};
    if (!Object.prototype.hasOwnProperty.call(pages, nextPage) && typeof onLoadPage === 'function') {
      try {
        const rows = await onLoadPage(professional.id, nextPage);
        if (rows === null || !activeRef.current) return;
      } catch (error) {
        if (activeRef.current && typeof onLoadPageError === 'function') onLoadPageError({ error, professional, page: nextPage });
        return;
      }
    }
    setPage(nextPage);
  };
  const goPrev = () => goToPage(currentPage - 1);
  const goNext = () => goToPage(currentPage + 1);

  const touchStartRef = useRef(null);

  const handleTouchStart = (event) => {
    const touch = event.touches?.[0];
    if (!touch) return;
    touchStartRef.current = { x: touch.clientX, y: touch.clientY };
  };

  const handleTouchEnd = (event) => {
    const start = touchStartRef.current;
    const touch = event.changedTouches?.[0];
    touchStartRef.current = null;
    if (!start || !touch || pageCount <= 1) return;
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    if (Math.abs(dx) < 45 || Math.abs(dx) < Math.abs(dy) * 1.2) return;
    if (dx < 0) goNext();
    else goPrev();
  };

  return (
    <div className="bg-dark-200 border border-gray-800 rounded-custom p-6">
      <div className="flex items-center justify-between mb-4">
        <div className="font-normal text-lg uppercase">{professional.name}</div>
        <div className="text-xs text-gray-500 uppercase">{totalCount} {totalCount === 1 ? counterSingular : counterPlural}</div>
      </div>

      {totalCount ? (
        <div>
          <div
            className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4 items-start"
            onTouchStart={handleTouchStart}
            onTouchEnd={handleTouchEnd}
          >
              {visibleServices.map(s => {
                const price = Number(s.price ?? 0);
                const effectivePrice = getEffectiveServicePrice(s);
                const isInactive = s.is_active === false;
                return (
                  <div key={s.id} className={`relative bg-dark-100 border rounded-custom p-5 ${isInactive ? 'border-gray-700' : 'border-gray-800'}`}>
                    <div className="flex justify-between items-start mb-4">
                      <span className="uppercase inline-flex items-center rounded-full border border-gray-700 bg-transparent px-3 py-1 text-xs text-gray-500">{s.duration_minutes} Min</span>
                      {effectivePrice < price ? (
                        <div className="text-xl font-normal text-green-400">R$ {formatMoneyBR(effectivePrice)}</div>
                      ) : (<div className="text-xl font-normal text-primary">R$ {formatMoneyBR(price)}</div>)}
                    </div>
                    <h3 className="flex items-center gap-2 text-sm font-normal text-white mb-0.5">
                      <span>{s.name}</span>
                      {isInactive && <span className="w-2.5 h-2.5 rounded-full bg-gray-500 shrink-0" />}
                    </h3>
                    <p className="text-xs text-gray-500 mb-4 uppercase">Prof: {professional.name}</p>
                    <div className="space-y-2">
                      <div className="flex gap-2">
                        <button onClick={() => toggleStatusService(s)} className={`flex-1 py-2 rounded-button text-sm border font-normal uppercase ${isInactive ? 'bg-green-500/10 border-green-500/30 text-green-300' : 'bg-yellow-500/10 border-yellow-500/30 text-yellow-300'}`}>
                          {isInactive ? 'Ativar' : 'Inativar'}
                        </button>
                        <button onClick={() => deleteService(s)} className="flex-1 py-2 bg-red-500/10 border border-red-500/30 text-red-300 rounded-button text-sm font-normal uppercase">Excluir</button>
                      </div>
                      <button onClick={async () => {
                          if (!await checkProfessionalAccess(s.professional_id)) return;
                          setEditingServiceId(s.id);
                          setFormService({ name: s.name || '', duration_minutes: String(s.duration_minutes ?? ''), price: String(s.price ?? ''), offer_price: String(s.offer_price ?? ''), professional_id: s.professional_id || '' });
                          setShowNewService(true);
                        }} className="w-full py-2 bg-blue-500/20 border border-blue-500/50 text-blue-400 rounded-button text-sm font-normal uppercase">Editar</button>
                    </div>
                  </div>
                );
              })}
            </div>

          {pageCount > 1 ? (
            <div className="flex items-center justify-center gap-3 mt-4">
              <button
                type="button"
                onClick={goPrev}
                disabled={currentPage === 0 || loadingPage !== null}
                className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-gray-700 text-gray-300 transition-colors hover:border-primary hover:text-primary disabled:opacity-30 disabled:cursor-not-allowed"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>

              {Array.from({ length: pageCount }).map((_, index) => (
                <button
                  key={index}
                  type="button"
                  onClick={() => goToPage(index)}
                  className={['rounded-full transition-all duration-300', index === currentPage ? 'w-4 h-2 bg-primary' : 'w-2 h-2 bg-gray-600 hover:bg-gray-400'].join(' ')}
                  aria-label={`Ir para página ${index + 1}`}
                  disabled={loadingPage !== null}
                />
              ))}

              <button
                type="button"
                onClick={goNext}
                disabled={currentPage === pageCount - 1 || loadingPage !== null}
                className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-gray-700 text-gray-300 transition-colors hover:border-primary hover:text-primary disabled:opacity-30 disabled:cursor-not-allowed"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          ) : null}
        </div>
      ) : <p className="text-gray-500">{emptyListMsg}</p>}
    </div>
  );
}

export default function ServicesSection({
  businessGroup,
  sectionTitle,
  partnerProfessional,
  setShowNewService,
  setEditingServiceId,
  setFormService,
  btnAddLabel,
  professionals,
  servicesByProfessional,
  servicePagesByProfessional = {},
  loadServicesPage,
  onLoadPageError,
  counterSingular,
  counterPlural,
  emptyListMsg,
  checkProfessionalAccess,
  deleteService,
  toggleStatusService,
}) {
  return (
    <div>
      <div className="flex justify-between items-center mb-6">
        <h2 className={businessGroup === 'services' ? 'text-2xl font-normal uppercase' : 'text-2xl font-normal'}>{sectionTitle}</h2>
        <button
          onClick={() => { const profId = partnerProfessional ? partnerProfessional.id : ''; setShowNewService(true); setEditingServiceId(null); setFormService({ ...EMPTY_SERVICE_FORM, professional_id: profId }); }}
          className="flex items-center gap-2 px-5 py-2.5 rounded-button font-normal uppercase border bg-gradient-to-r from-primary to-yellow-600 text-black border-transparent">
          <Plus className="w-5 h-5" />{btnAddLabel}
        </button>
      </div>
      {professionals.length === 0 ? <div className="text-gray-500">:(</div> : (
        <div className="space-y-4">
          {professionals.map(p => {
            const serviceItems = (servicesByProfessional.get(p.id) || []).slice().sort((a, b) => {
              if (a.is_active !== b.is_active) return a.is_active === false ? 1 : -1;
              return Number(b.price || 0) - Number(a.price || 0);
            });
            const pageState = servicePagesByProfessional?.[p.id] || { pages: { 0: serviceItems }, totalCount: serviceItems.length, loadingPage: null, version: 0 };
            return (
              <ProfessionalServicesBlock
                key={p.id}
                professional={p}
                serviceItems={serviceItems}
                pageState={pageState}
                onLoadPage={loadServicesPage}
                onLoadPageError={onLoadPageError}
                counterSingular={counterSingular}
                counterPlural={counterPlural}
                emptyListMsg={emptyListMsg}
                checkProfessionalAccess={checkProfessionalAccess}
                deleteService={deleteService}
                toggleStatusService={toggleStatusService}
                setEditingServiceId={setEditingServiceId}
                setFormService={setFormService}
                setShowNewService={setShowNewService}
              />
            );
          })}
        </div>
      )}
    </div>
  );
}
