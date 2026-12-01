import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

const REVIEWS_PER_PAGE = 12;

function Stars5Char({ value = 0, size = 14 }) {
  const v = Math.max(0, Math.min(5, Number(value || 0)));
  const sizeClass = size === 16 ? 'text-base' : size === 18 ? 'text-lg' : 'text-sm';
  return (
    <div className="flex items-center gap-1" aria-label={`Nota ${v} de 5`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <span
          key={i}
          className={`${sizeClass} leading-none ${i <= v ? 'text-primary' : 'text-gray-300'}`}
          aria-hidden="true"
        >
          ★
        </span>
      ))}
    </div>
  );
}

export default function PaginatedReviews({
  reviews,
  businessNameLabel,
  isLight,
  hasMore = false,
  loadingMore = false,
  onLoadMore,
  onLoadMoreError,
}) {
  const [page, setPage] = useState(0);
  const loadedPages = Math.max(1, Math.ceil(reviews.length / REVIEWS_PER_PAGE));
  const totalPages = loadedPages + (hasMore ? 1 : 0);
  const start = page * REVIEWS_PER_PAGE;
  const items = reviews.slice(start, start + REVIEWS_PER_PAGE);
  const navBtnCl = isLight ? 'hover:bg-vcard2 text-vmuted hover:text-vtext' : 'hover:bg-vcard2 text-vsub hover:text-vtext';
  const dotInact = isLight ? 'bg-vborder hover:bg-vsub/40' : 'bg-gray-700 hover:bg-gray-500';
  const comentCl = isLight ? 'text-vsub' : 'text-vsub';
  const touchStartRef = useRef(null);

  useEffect(() => {
    const lastValidPage = Math.max(0, loadedPages - 1);
    setPage((prev) => Math.min(prev, lastValidPage));
  }, [loadedPages]);

  const goPrev = () => setPage((p) => Math.max(0, p - 1));
  const goToPage = async (targetPage) => {
    const safeTarget = Math.max(0, Math.min(targetPage, totalPages - 1));
    if (safeTarget < loadedPages) {
      setPage(safeTarget);
      return;
    }
    if (!hasMore || loadingMore || typeof onLoadMore !== 'function') return;
    try {
      const didLoad = await onLoadMore();
      if (didLoad !== false) setPage(safeTarget);
    } catch (error) {
      if (typeof onLoadMoreError === 'function') onLoadMoreError(error);
    }
  };
  const goNext = () => {
    if (page < loadedPages - 1) {
      setPage((p) => p + 1);
      return;
    }
    goToPage(page + 1);
  };
  const handleTouchStart = (event) => {
    const touch = event.touches?.[0];
    if (!touch) return;
    touchStartRef.current = { x: touch.clientX, y: touch.clientY };
  };
  const handleTouchEnd = (event) => {
    const start = touchStartRef.current;
    const touch = event.changedTouches?.[0];
    touchStartRef.current = null;
    if (!start || !touch || totalPages <= 1) return;
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    if (Math.abs(dx) < 45 || Math.abs(dx) < Math.abs(dy) * 1.2) return;
    if (dx < 0) goNext();
    else goPrev();
  };

  return (
    <div>
      <div className="columns-1 sm:columns-2 lg:columns-3 gap-4" onTouchStart={handleTouchStart} onTouchEnd={handleTouchEnd}>
        {items.map((dep) => (
          <div key={dep.id} className="mb-4 w-full break-inside-avoid bg-vcard border border-vborder rounded-custom p-4 relative">
            <div className="absolute top-3 right-3">
              {dep.professional_id && dep.professionals?.name ? (
                <span className="inline-flex items-center justify-center min-h-5 px-2.5 py-1 bg-vprimary/10 border border-vprimary/30 rounded-button text-[10px] leading-none text-vprimary font-normal uppercase">
                  {dep.professionals.name}
                </span>
              ) : (
                <span className="inline-flex items-center justify-center min-h-5 px-2.5 py-1 bg-blue-500/20 border border-blue-500/30 rounded-button text-[10px] leading-none text-blue-500 font-normal uppercase">
                  {businessNameLabel}
                </span>
              )}
            </div>
            <div className="flex items-center gap-3 mb-3">
              {dep.avatarClientUrl ? (
                <div className="w-10 h-10 rounded-full overflow-hidden border border-vborder bg-vcard2 shrink-0">
                  <img src={dep.avatarClientUrl} alt={dep.users?.name} className="w-full h-full object-cover" />
                </div>
              ) : (
                <div className="w-10 h-10 bg-gradient-to-br from-blue-500 to-purple-600 rounded-full flex items-center justify-center text-white font-normal shrink-0">
                  {dep.users?.name?.[0] || 'A'}
                </div>
              )}
              <div className="flex-1">
                <p className="text-sm font-normal uppercase">{dep.users?.name || 'Cliente'}</p>
                <Stars5Char value={dep.rating} size={14} />
              </div>
            </div>
            {dep.comment && <p className={`text-sm font-normal ${comentCl}`}>{dep.comment}</p>}
          </div>
        ))}
      </div>
      {totalPages > 1 && (
        <div className="flex items-center justify-center gap-4 mt-6">
          <button type="button" onClick={goPrev} disabled={page === 0 || loadingMore} className={`inline-flex h-7 w-7 items-center justify-center rounded-full bg-transparent border border-vborder transition-colors disabled:opacity-30 disabled:cursor-not-allowed hover:border-vsub ${navBtnCl}`}>
            <ChevronLeft className="w-4 h-4" />
          </button>
          <div className="flex items-center justify-center gap-3">
            {Array.from({ length: totalPages }).map((_, i) => (
            <button
              type="button"
              key={i}
              onClick={() => goToPage(i)}
              disabled={loadingMore}
              className={['rounded-full transition-all duration-300', i === page ? 'w-4 h-2 bg-vprimary' : `w-2 h-2 ${dotInact}`].join(' ')}
              aria-label={`Página ${i + 1}`}
            />
            ))}
          </div>
          <button type="button" onClick={goNext} disabled={loadingMore || (!hasMore && page >= loadedPages - 1)} className={`inline-flex h-7 w-7 items-center justify-center rounded-full bg-transparent border border-vborder transition-colors disabled:opacity-30 disabled:cursor-not-allowed hover:border-vsub ${navBtnCl}`}>
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
}
