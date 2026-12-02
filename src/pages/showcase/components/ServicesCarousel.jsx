import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { CalendarIcon, CheckIcon, SelectIcon } from '../../../components/icons';
import { formatMoneyBR, getEffectiveServicePrice } from '../../../utils/money';
import { SERVICES_PAGE_SIZE } from '../../../utils/services';

function ServiceButtons({
  service,
  professional,
  selectedProfessionalId,
  selectedServices = [],
  isProfessional,
  onBookNow,
  onOfferBookingClick,
  onToggleSelectedService,
  isLight,
  animateOffer,
}) {
  const selected = Array.isArray(selectedServices) ? selectedServices : [];
  const isSelected = selected.some((item) => item.id === service.id);
  const hasSelectedServices = selected.length > 0;
  const outroProfSel = hasSelectedServices && selectedProfessionalId !== null && selectedProfessionalId !== professional.id;
  const bookingDisabled = !!isProfessional || hasSelectedServices;
  const selectionDisabled = !!isProfessional || outroProfSel;

  let selectionClass;
  if (isProfessional || outroProfSel) {
    selectionClass = 'bg-vcard2 border-vborder text-vmuted cursor-not-allowed opacity-30';
  } else if (isSelected) {
    selectionClass = isLight ? 'bg-vprimary/10 border-vprimary text-vtext' : 'bg-primary/15 border-primary text-primary';
  } else if (hasSelectedServices) {
    selectionClass = isLight
      ? 'bg-vcard border-vborder text-vsub hover:border-vprimary hover:text-vtext'
      : 'bg-vcard2 border-vborder text-white hover:border-primary hover:text-primary';
  } else {
    selectionClass = isLight
      ? 'bg-vcard border-vborder text-vsub hover:border-vprimary hover:text-vtext'
      : 'bg-vcard2 border-vborder text-vsub hover:border-primary hover:text-primary';
  }

  const bookingClass = bookingDisabled
    ? 'bg-vcard2 border border-vborder text-vmuted cursor-not-allowed opacity-40'
    : isLight
      ? 'bg-vprimary text-vprimary-text hover:opacity-90'
      : 'bg-gradient-to-r from-primary to-yellow-600 text-black hover:opacity-90';

  return (
    <div className="flex gap-2 mt-3">
      <button
        type="button"
        onClick={() => {
          if (bookingDisabled) return;
          onOfferBookingClick?.(service.id);
          onBookNow(professional, [service]);
        }}
        disabled={bookingDisabled}
        aria-label={`Agendar ${service.name}`}
        className={`flex-1 py-2.5 rounded-button text-sm font-normal uppercase transition-all flex items-center justify-center gap-1.5 ${bookingClass} ${animateOffer ? 'offer-booking-cta' : ''}`}
      >
        <CalendarIcon
          className={[
            'w-3.5 h-3.5',
            bookingDisabled ? 'opacity-40' : 'opacity-90',
          ].join(' ')}
        />
        {animateOffer ? (
          <span className="offer-booking-label" aria-hidden="true">
            <span className="offer-booking-standard">Agendar</span>
            <span className="offer-booking-drop">Baixou</span>
          </span>
        ) : 'Agendar'}
      </button>
      <button
        type="button"
        onClick={() => !selectionDisabled && onToggleSelectedService(professional, service)}
        disabled={selectionDisabled}
        className={`flex-1 py-2.5 rounded-button text-sm font-normal uppercase transition-all flex items-center justify-center gap-1.5 border ${selectionClass}`}
      >
        {isSelected ? (
          <>
            <CheckIcon className="w-3.5 h-3.5" />
            Selecionado
          </>
        ) : (
          <>
            <SelectIcon
              className={[
                'w-3.5 h-3.5',
                selectionDisabled ? 'opacity-40' : 'opacity-80',
              ].join(' ')}
            />
            Selecionar
          </>
        )}
      </button>
    </div>
  );
}

function ServiceCard({
  service,
  professional,
  selectedProfessionalId,
  selectedServices = [],
  isProfessional,
  onBookNow,
  onOfferBookingClick,
  onToggleSelectedService,
  isLight,
  offerHighlightEnded,
}) {
  const cardRef = useRef(null);
  const [isCardVisible, setIsCardVisible] = useState(false);
  const selected = Array.isArray(selectedServices) ? selectedServices : [];
  const price = Number(service.price ?? 0);
  const effectivePrice = getEffectiveServicePrice(service);
  const hasDiscount = effectivePrice < price;
  const animateOffer = hasDiscount && isCardVisible && !offerHighlightEnded && !isProfessional && selected.length === 0;

  useEffect(() => {
    const node = cardRef.current;
    if (!hasDiscount || offerHighlightEnded || !node || typeof IntersectionObserver === 'undefined') return undefined;

    const observer = new IntersectionObserver(([entry]) => {
      setIsCardVisible(entry.intersectionRatio >= 0.6);
    }, { threshold: 0.6 });
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasDiscount, offerHighlightEnded]);

  return (
    <div ref={cardRef} className="bg-vcard2 border border-vborder rounded-custom p-4">
      <div className="flex items-start justify-between gap-3">
        <span className="inline-flex items-center rounded-full border border-vborder bg-transparent px-3 py-1 text-xs text-vmuted font-normal shrink-0">
          {service.duration_minutes} MIN
        </span>
        {hasDiscount ? (
          <div className="font-normal text-base text-voferta shrink-0">R$ {formatMoneyBR(effectivePrice)}</div>
        ) : (
          <div className="text-vprimary font-normal text-base shrink-0">R$ {formatMoneyBR(effectivePrice)}</div>
        )}
      </div>
      <div className="font-normal text-sm leading-tight mt-4">{service.name}</div>
      <ServiceButtons
        service={service}
        professional={professional}
        selectedProfessionalId={selectedProfessionalId}
        selectedServices={selected}
        isProfessional={isProfessional}
        onBookNow={onBookNow}
        onOfferBookingClick={hasDiscount ? onOfferBookingClick : undefined}
        onToggleSelectedService={onToggleSelectedService}
        isLight={isLight}
        animateOffer={animateOffer}
      />
    </div>
  );
}

export default function ServicesCarousel({
  serviceItems = [],
  pages = null,
  totalCount = null,
  loadingPage = null,
  version = 0,
  onLoadPage,
  onLoadPageError,
  professional,
  selectedProfessionalId,
  selectedServices = [],
  isProfessional,
  onBookNow,
  onToggleSelectedService,
  emptyMsg,
  isLight,
}) {
  const [page, setPage] = useState(0);
  const [animDir, setAnimDir] = useState(null);
  const [displayedPage, setDisplayedPage] = useState(0);
  const [isAnimating, setIsAnimating] = useState(false);
  const [loadingTargetPage, setLoadingTargetPage] = useState(null);
  const [offersWithEndedHighlights, setOffersWithEndedHighlights] = useState(() => new Set());
  const touchStartX = useRef(null);
  const animationTimeoutRef = useRef(null);
  const safeServiceItems = Array.isArray(serviceItems) ? serviceItems : [];
  const selected = Array.isArray(selectedServices) ? selectedServices : [];
  const endOfferHighlight = (id) => {
    setOffersWithEndedHighlights((previous) => {
      if (previous.has(id)) return previous;
      const updatedItems = new Set(previous);
      updatedItems.add(id);
      return updatedItems;
    });
  };
  const totalItems = Number.isFinite(Number(totalCount)) ? Number(totalCount) : safeServiceItems.length;
  const totalPages = Math.ceil(totalItems / SERVICES_PAGE_SIZE);
  const getPageItems = (pageIndex) => {
    if (pages && Object.prototype.hasOwnProperty.call(pages, pageIndex)) return pages[pageIndex] || [];
    return safeServiceItems.slice(
      pageIndex * SERVICES_PAGE_SIZE,
      pageIndex * SERVICES_PAGE_SIZE + SERVICES_PAGE_SIZE
    );
  };

  useEffect(() => {
    if (animationTimeoutRef.current) {
      clearTimeout(animationTimeoutRef.current);
      animationTimeoutRef.current = null;
    }
    setPage(0);
    setDisplayedPage(0);
    setAnimDir(null);
    setIsAnimating(false);
    setLoadingTargetPage(null);
  }, [professional.id, version]);

  useEffect(() => {
    const lastPage = Math.max(totalPages - 1, 0);
    if (page <= lastPage && displayedPage <= lastPage) return;
    if (animationTimeoutRef.current) {
      clearTimeout(animationTimeoutRef.current);
      animationTimeoutRef.current = null;
    }
    setPage((prev) => Math.min(prev, lastPage));
    setDisplayedPage((prev) => Math.min(prev, lastPage));
    setAnimDir(null);
    setIsAnimating(false);
  }, [displayedPage, page, totalPages]);

  useEffect(() => () => {
    if (animationTimeoutRef.current) clearTimeout(animationTimeoutRef.current);
  }, []);

  const ensurePage = async (idx) => {
    if (!pages || Object.prototype.hasOwnProperty.call(pages, idx) || typeof onLoadPage !== 'function') return true;
    try {
      setLoadingTargetPage(idx);
      await onLoadPage(professional.id, idx);
      return true;
    } catch (error) {
      if (typeof onLoadPageError === 'function') onLoadPageError({ error, professional, page: idx });
      return false;
    } finally {
      setLoadingTargetPage(null);
    }
  };

  const goToPage = async (idx) => {
    const nextPage = Math.max(0, Math.min(idx, totalPages - 1));
    if (nextPage === page || isAnimating || loadingTargetPage !== null || loadingPage !== null) return;
    const loaded = await ensurePage(nextPage);
    if (!loaded) return;
    const dir = nextPage > page ? 'left' : 'right';
    setAnimDir(dir);
    setIsAnimating(true);
    setPage(nextPage);
    if (animationTimeoutRef.current) clearTimeout(animationTimeoutRef.current);
    animationTimeoutRef.current = setTimeout(() => {
      setDisplayedPage(nextPage);
      setAnimDir(null);
      setIsAnimating(false);
      animationTimeoutRef.current = null;
    }, 320);
  };

  const onTouchStart = (e) => {
    touchStartX.current = e.touches[0].clientX;
  };

  const onTouchEnd = (e) => {
    if (touchStartX.current === null) return;
    const diff = touchStartX.current - e.changedTouches[0].clientX;
    if (Math.abs(diff) > 40) goToPage(page + (diff > 0 ? 1 : -1));
    touchStartX.current = null;
  };

  if (!totalItems) return <p className="text-vmuted font-normal">{emptyMsg}</p>;

  const previousPage = displayedPage;
  const targetPage = page;
  const previousItems = getPageItems(previousPage);
  const newItems = getPageItems(targetPage);
  const visibleItems = isAnimating ? previousItems : newItems;
  const slideOutClass = animDir === 'left' ? '-translate-x-full' : animDir === 'right' ? 'translate-x-full' : 'translate-x-0';
  const slideInClass = isAnimating
    ? animDir === 'left'
      ? 'translate-x-full'
      : animDir === 'right'
        ? '-translate-x-full'
        : 'translate-x-0'
    : 'translate-x-0';
  const slideTransitionClass = isAnimating ? 'carousel-slide-transition' : 'carousel-slide-no-transition';
  const dotInactive = isLight ? 'bg-vborder hover:bg-vsub/40' : 'bg-gray-700 hover:bg-gray-500';
  const navBtnCl = isLight ? 'hover:bg-vcard2 text-vmuted hover:text-vtext' : 'hover:bg-vcard2 text-vsub hover:text-vtext';

  return (
    <div onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
      <div className="relative overflow-hidden">
        {isAnimating && (
          <div
            className={`absolute inset-x-0 top-0 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 ${slideOutClass} carousel-slide-transition`}
          >
            {previousItems.map((item) => (
              <ServiceCard
                key={item.id}
                service={item}
                professional={professional}
                selectedProfessionalId={selectedProfessionalId}
                selectedServices={selected}
                isProfessional={isProfessional}
                onBookNow={onBookNow}
                onOfferBookingClick={endOfferHighlight}
                onToggleSelectedService={onToggleSelectedService}
                isLight={isLight}
                offerHighlightEnded={offersWithEndedHighlights.has(item.id)}
              />
            ))}
          </div>
        )}
        <div
          className={`grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 ${slideInClass} ${slideTransitionClass}`}
        >
          {(isAnimating ? newItems : visibleItems).map((item) => (
            <ServiceCard
              key={item.id}
              service={item}
              professional={professional}
              selectedProfessionalId={selectedProfessionalId}
              selectedServices={selected}
              isProfessional={isProfessional}
              onBookNow={onBookNow}
              onOfferBookingClick={endOfferHighlight}
              onToggleSelectedService={onToggleSelectedService}
              isLight={isLight}
              offerHighlightEnded={offersWithEndedHighlights.has(item.id)}
            />
          ))}
        </div>
      </div>
      {totalPages > 1 && (
        <div className="flex items-center justify-center gap-3 mt-4">
          <button type="button" onClick={() => goToPage(page - 1)} disabled={page === 0 || loadingTargetPage !== null || loadingPage !== null} className={`inline-flex h-7 w-7 items-center justify-center rounded-full border border-vborder transition-colors disabled:opacity-30 disabled:cursor-not-allowed ${navBtnCl}`}>
            <ChevronLeft className="w-4 h-4" />
          </button>
          {Array.from({ length: totalPages }).map((_, i) => (
            <button
              type="button"
              key={i}
              onClick={() => goToPage(i)}
              className={['rounded-full transition-all duration-300', i === page ? 'w-4 h-2 bg-vprimary' : `w-2 h-2 ${dotInactive}`].join(' ')}
              aria-label={`Página ${i + 1}`}
            />
          ))}
          <button type="button" onClick={() => goToPage(page + 1)} disabled={page === totalPages - 1 || loadingTargetPage !== null || loadingPage !== null} className={`inline-flex h-7 w-7 items-center justify-center rounded-full border border-vborder transition-colors disabled:opacity-30 disabled:cursor-not-allowed ${navBtnCl}`}>
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
}
