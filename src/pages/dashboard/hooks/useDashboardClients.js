import { useCallback, useEffect, useState } from 'react';
import { fetchClientsDashboard } from '../api/dashboardApi';
import { getRequestErrorKey } from '../../../utils/requestError';
import { ptBR } from '../../../feedback/messages/ptBR';
import { useFeedback } from '../../../feedback/useFeedback';

const CLIENTES_PAGE_SIZE = 50;

export function useDashboardClients({ businessId }) {
  const feedback = useFeedback();
  const [clients, setClients] = useState([]);
  const [clientsHasMore, setClientsHasMore] = useState(false);
  const [clientsLoading, setClientsLoading] = useState(false);
  const [clientsLoadingMore, setClientsLoadingMore] = useState(false);
  const [clientsError, setClientsError] = useState('');

  const loadClients = useCallback(async ({ cursor = null, append = false } = {}) => {
    if (!businessId) return;
    const rows = await fetchClientsDashboard({
      businessId,
      limit: CLIENTES_PAGE_SIZE + 1,
      cursor,
    });
    const visibleRows = rows.slice(0, CLIENTES_PAGE_SIZE);

    setClients((prev) => {
      const next = append ? [...prev, ...visibleRows] : visibleRows;
      const seen = new Set();
      return next.filter((item) => {
        if (!item?.client_id || seen.has(item.client_id)) return false;
        seen.add(item.client_id);
        return true;
      });
    });
    setClientsHasMore(rows.length > CLIENTES_PAGE_SIZE);
  }, [businessId]);

  useEffect(() => {
    if (!businessId) {
      setClients([]);
      setClientsHasMore(false);
      return;
    }

    let active = true;
    setClientsLoading(true);
    setClientsError('');
    setClientsHasMore(false);

      loadClients({ cursor: null, append: false })
      .catch((error) => {
        if (!active) return;
        setClients([]);
        const requestKey = getRequestErrorKey(error);
        if (requestKey === 'alerts.request_timeout') {
          setClientsError(ptBR.dashboard.inline_errors.clients_load_timeout);
        } else if (requestKey === 'alerts.rate_limit_exceeded') {
          setClientsError(ptBR.alerts.rate_limit_exceeded.body);
        } else {
          console.error('Dashboard clients load error:', error);
          setClientsError(ptBR.dashboard.inline_errors.clients_load_error);
        }
      })
      .finally(() => {
        if (active) setClientsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [loadClients, businessId]);

  const loadMoreClients = useCallback(async () => {
    if (clientsLoadingMore || !clientsHasMore || !businessId) return;
    try {
      setClientsLoadingMore(true);
      const cursor = clients.length ? clients[clients.length - 1] : null;
      await loadClients({ cursor, append: true });
    } catch (error) {
      const requestKey = getRequestErrorKey(error);
      let message;
      if (requestKey === 'alerts.request_timeout') {
        message = ptBR.dashboard.inline_errors.clients_load_more_timeout;
      } else if (requestKey === 'alerts.rate_limit_exceeded') {
        message = ptBR.alerts.rate_limit_exceeded.body;
      } else {
        console.error('Dashboard clients load more error:', error);
        message = ptBR.dashboard.inline_errors.clients_load_more_error;
      }
      feedback.showCustom({ title: 'Clientes', body: message, variant: 'danger', screen: 'dark', buttonText: 'OK' });
    } finally {
      setClientsLoadingMore(false);
    }
  }, [clients, clientsHasMore, clientsLoadingMore, feedback, loadClients, businessId]);

  return {
    clients,
    clientsLoading,
    clientsError,
    clientsHasMore,
    clientsLoadingMore,
    loadMoreClients,
  };
}
