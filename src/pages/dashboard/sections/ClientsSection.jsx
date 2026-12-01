import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useFeedback } from '../../../feedback/useFeedback';
import { UsersIcon, CalendarIcon } from '../../../components/icons';
import { formatDateBRFromISO } from '../utils';
import { getPublicUrl } from '../api/dashboardApi';
import { formatMoneyBR } from '../../../utils/money';

const CLIENTES_PER_PAGE = 6;

function ClientCard({ client, itemLabelText, onBookForClient }) {
  const avatarUrl = getPublicUrl('avatars', client.client_avatar_path);
  const name = String(client.client_name || 'Cliente').trim();
  const inicial = name?.[0]?.toUpperCase() || '?';

  return (
    <div className="bg-dark-200 border border-gray-800 rounded-custom p-4 h-full flex flex-col">
      <div className="flex items-start gap-3 mb-4">
        <div className="w-12 h-12 rounded-full overflow-hidden border border-gray-700 bg-dark-100 flex items-center justify-center shrink-0">
          {avatarUrl ? (
            <img src={avatarUrl} alt={name} className="w-full h-full object-cover" />
          ) : (
            <span className="text-primary text-lg font-normal">{inicial}</span>
          )}
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="text-base font-normal text-white truncate uppercase">{name}</h3>
        </div>
      </div>

      <div className="mb-4 space-y-3">
        <div className="text-xs text-gray-500 uppercase mb-3">ÚLTIMO AGENDAMENTO</div>
        <div className="min-w-0">
          <div className="text-primary text-sm leading-snug break-words">{client.latest_service_name || itemLabelText}</div>
        </div>
        <div className="grid grid-cols-2 gap-4 text-sm">
          <div className="min-w-0">
            <div className="text-xs text-gray-500 mb-1">DATA</div>
            <div className="text-white truncate">{formatDateBRFromISO(client.latest_date)}</div>
          </div>
          <div className="min-w-0">
            <div className="text-xs text-gray-500 mb-1">VALOR</div>
            <div className="text-white truncate">R$ {formatMoneyBR(client.latest_price)}</div>
          </div>
        </div>
      </div>

      <button
        type="button"
        onClick={() => onBookForClient(client)}
        className="mt-auto w-full py-2 bg-primary/20 hover:bg-primary/30 border border-primary/50 text-primary rounded-button text-sm font-normal uppercase transition-all flex items-center justify-center gap-2"
      >
        <CalendarIcon className="w-4 h-4" />
        AGENDAR CLIENTE
      </button>
    </div>
  );
}

export default function ClientsSection({
  clients,
  clientsLoading,
  clientsError,
  clientsHasMore,
  clientsLoadingMore,
  loadMoreClients,
  onBookForClient,
  itemLabel = 'SERV',
}) {
  const itemLabelText = String(itemLabel || 'SERV').toUpperCase();
  const [page, setPage] = useState(0);
  const feedback = useFeedback();

  useEffect(() => {
    if (!clientsError) return;
    feedback.showCustom({ title: 'Clientes', body: clientsError, variant: 'danger', screen: 'dark', buttonText: 'OK' });
  }, [clientsError, feedback]);

  const pageCount = Math.max(1, Math.ceil(clients.length / CLIENTES_PER_PAGE));
  const currentPage = Math.min(page, pageCount - 1);
  const canGoNext = currentPage < pageCount - 1 || clientsHasMore;

  useEffect(() => {
    setPage((prev) => Math.min(prev, pageCount - 1));
  }, [pageCount]);

  const visibleClients = useMemo(() => {
    const start = currentPage * CLIENTES_PER_PAGE;
    return clients.slice(start, start + CLIENTES_PER_PAGE);
  }, [clients, currentPage]);

  const goPrev = () => setPage((prev) => Math.max(prev - 1, 0));

  const goNext = async () => {
    if (currentPage < pageCount - 1) {
      setPage((prev) => prev + 1);
      return;
    }
    if (!clientsHasMore || clientsLoadingMore) return;
    await loadMoreClients();
    setPage((prev) => prev + 1);
  };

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
    if (!start || !touch || (pageCount <= 1 && !clientsHasMore)) return;
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    if (Math.abs(dx) < 45 || Math.abs(dx) < Math.abs(dy) * 1.2) return;
    if (dx < 0) goNext();
    else goPrev();
  };

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <h2 className="text-2xl font-normal">CLIENTES</h2>
      </div>

      {clientsLoading ? (
        <div className="text-gray-500 text-center py-12">CARREGANDO CLIENTES...</div>
      ) : clientsError ? (
        null
      ) : clients.length > 0 ? (
        <div>
          <div
            className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4"
            onTouchStart={handleTouchStart}
            onTouchEnd={handleTouchEnd}
          >
            {visibleClients.map((client) => (
              <ClientCard key={client.client_id} client={client} itemLabelText={itemLabelText} onBookForClient={onBookForClient} />
            ))}
          </div>

          {(pageCount > 1 || clientsHasMore) ? (
            <div className="flex items-center justify-center gap-3 mt-4">
              <button
                type="button"
                onClick={goPrev}
                disabled={currentPage === 0}
                className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-gray-700 text-gray-300 transition-colors hover:border-primary hover:text-primary disabled:opacity-30 disabled:cursor-not-allowed"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>

              {Array.from({ length: pageCount }).map((_, index) => (
                <button
                  key={index}
                  type="button"
                  onClick={() => setPage(index)}
                  className={['rounded-full transition-all duration-300', index === currentPage ? 'w-4 h-2 bg-primary' : 'w-2 h-2 bg-gray-600 hover:bg-gray-400'].join(' ')}
                  aria-label={`Ir para página ${index + 1}`}
                />
              ))}
              {clientsHasMore ? (
                <span className="w-2 h-2 rounded-full bg-gray-800" aria-hidden="true" />
              ) : null}

              <button
                type="button"
                onClick={goNext}
                disabled={!canGoNext || clientsLoadingMore}
                className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-gray-700 text-gray-300 transition-colors hover:border-primary hover:text-primary disabled:opacity-30 disabled:cursor-not-allowed"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="text-center py-12">
          <UsersIcon className="w-16 h-16 mx-auto mb-4 text-gray-500 opacity-40" />
          <p className="text-gray-500 text-sm font-medium">:(</p>
        </div>
      )}
    </div>
  );
}
