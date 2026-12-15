import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchClientsDashboard } from '../api/dashboardReportingApi';
import { getRequestErrorKey } from '../../../shared/lib/errors/requestError';
import { ptBR } from '../../../feedback/messages/ptBR';
import { useFeedback } from '../../../feedback/useFeedback';

const CLIENTS_PAGE_SIZE = 50;

export function useDashboardClients({ businessId }) {
  const feedback = useFeedback();
  const [clients, setClients] = useState([]);
  const [clientsHasMore, setClientsHasMore] = useState(false);
  const [clientsLoading, setClientsLoading] = useState(Boolean(businessId));
  const [clientsLoadingMore, setClientsLoadingMore] = useState(false);
  const [clientsError, setClientsError] = useState('');
  const [previousBusinessId, setPreviousBusinessId] = useState(businessId);
  const requestScope = useRef(null);
  if (previousBusinessId !== businessId) {
    setPreviousBusinessId(businessId);
    setClients([]);
    setClientsHasMore(false);
    setClientsError('');
    setClientsLoading(Boolean(businessId));
    setClientsLoadingMore(false);
  }

  const loadClients = useCallback(async ({ cursor = null, append = false, isCurrent }) => {
    if (!businessId) return;
    const rows = await fetchClientsDashboard({
      businessId,
      limit: CLIENTS_PAGE_SIZE + 1,
      cursor,
    });
    if (!isCurrent()) return;
    const visibleRows = rows.slice(0, CLIENTS_PAGE_SIZE);

    setClients((prev) => {
      const next = append ? [...prev, ...visibleRows] : visibleRows;
      const seen = new Set();
      return next.filter((item) => {
        if (!item?.client_id || seen.has(item.client_id)) return false;
        seen.add(item.client_id);
        return true;
      });
    });
    setClientsHasMore(rows.length > CLIENTS_PAGE_SIZE);
  }, [businessId]);

  useEffect(() => {
    if (!businessId) return;
    const scope = {};
    requestScope.current = scope;
    const isCurrent = () => requestScope.current === scope;

    loadClients({ cursor: null, append: false, isCurrent })
      .catch((error) => {
        if (!isCurrent()) return;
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
        if (isCurrent()) setClientsLoading(false);
      });

    return () => {
      requestScope.current = null;
    };
  }, [loadClients, businessId]);

  const loadMoreClients = useCallback(async () => {
    if (clientsLoadingMore || !clientsHasMore || !businessId) return;
    const scope = requestScope.current;
    if (!scope) return;
    const isCurrent = () => requestScope.current === scope;
    try {
      setClientsLoadingMore(true);
      const cursor = clients.length ? clients[clients.length - 1] : null;
      await loadClients({ cursor, append: true, isCurrent });
    } catch (error) {
      if (!isCurrent()) return;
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
      feedback.showCustom({ title: ptBR.dashboard.alert_titles.clients, body: message, variant: 'danger', screen: 'dark', buttonText: ptBR.alerts.actions.ok });
    } finally {
      if (isCurrent()) setClientsLoadingMore(false);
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
