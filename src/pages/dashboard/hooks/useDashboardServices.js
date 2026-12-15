import { useCallback, useMemo, useState } from 'react';
import { fetchServicesFirstPages, fetchServicesPage } from '../api/dashboardServicesApi';
import { buildServicePagesByProfessional, flattenServicePages, SERVICES_PAGE_SIZE } from '../../../entities/service/servicePages';

const isServicePageKey = (key) => key.startsWith('services:');

function getServiceCursor(rows) {
  const last = rows?.at(-1);
  return last ? { is_active: last.is_active, price: last.price, id: last.id } : null;
}

export function useDashboardServices({ businessId, professionals, loadDataRunRef, runPageRequest, abortPage, abortPages }) {
  const [servicePagesByProfessional, setServicePagesByProfessional] = useState({});
  const services = useMemo(() => flattenServicePages(servicePagesByProfessional), [servicePagesByProfessional]);
  const loadServicesPage = useCallback(async (professionalId, page = 0, { force = false } = {}) => {
    const id = businessId;
    if (!id || !professionalId) return [];
    const pageIndex = Math.max(0, Number(page) || 0);
    const currentState = servicePagesByProfessional?.[professionalId] || { pages: {}, totalCount: 0, version: 0 };
    const cached = currentState.pages?.[pageIndex];
    if (cached && !force) return cached;

    const runId = loadDataRunRef.current;
    return runPageRequest({
      key: `services:${professionalId}`,
      isActive: () => runId === loadDataRunRef.current,
      setLoadingMore: (loading) => {
        setServicePagesByProfessional((current) => ({
          ...current,
          [professionalId]: {
            ...(current[professionalId] || { pages: {}, totalCount: 0, version: 0 }),
            loadingPage: loading ? pageIndex : null,
          },
        }));
      },
      run: async (signal, isCurrent) => {
        const pages = force ? {} : { ...(currentState.pages || {}) };
        let totalCount = force ? 0 : Number(currentState.totalCount || 0);

        for (let index = 0; index <= pageIndex; index += 1) {
          if (pages[index] && !force) continue;

          const cursor = index === 0 ? null : getServiceCursor(pages[index - 1]);
          if (index > 0 && !cursor) {
            pages[index] = [];
            break;
          }

          const { rows, totalCount: nextTotalCount } = await fetchServicesPage({
            businessId: id,
            professionalId,
            limit: SERVICES_PAGE_SIZE,
            cursor,
            signal,
          });
          if (!isCurrent()) return null;
          pages[index] = rows;
          if (rows.length > 0 || index === 0) totalCount = nextTotalCount;
        }

        const targetRows = pages[pageIndex] || [];
        setServicePagesByProfessional((current) => {
          const previous = current[professionalId] || { pages: {}, totalCount: 0, version: 0 };
          return {
            ...current,
            [professionalId]: {
              ...previous,
              pages,
              totalCount: targetRows.length > 0 || pageIndex === 0 ? totalCount : previous.totalCount,
              loadingPage: null,
              version: force ? previous.version + 1 : previous.version,
            },
          };
        });
        return targetRows;
      },
    });
  }, [businessId, loadDataRunRef, runPageRequest, servicePagesByProfessional]);

  const reloadServices = useCallback(async (requestedBusinessId, professionalIds, isActive) => {
    if (isActive?.() === false) return null;
    const id = requestedBusinessId || businessId;
    const ids = professionalIds || professionals.map((item) => item.id);
    if (!id) return false;
    if (!ids.length) {
      abortPages(isServicePageKey);
      setServicePagesByProfessional({});
      return true;
    }
    const runId = loadDataRunRef.current;
    const rows = await fetchServicesFirstPages({
      businessId: id,
      professionalIds: ids,
      limit: SERVICES_PAGE_SIZE,
    });
    if (runId !== loadDataRunRef.current || isActive?.() === false) return null;
    setServicePagesByProfessional((current) => {
      const next = { ...current, ...buildServicePagesByProfessional(rows, ids, current) };
      return next;
    });
    for (const professionalId of ids) abortPage(`services:${professionalId}`);
    return true;
  }, [abortPage, abortPages, businessId, loadDataRunRef, professionals]);

  const applyServiceFirstPages = useCallback((rows, professionalIds) => {
    abortPages(isServicePageKey);
    setServicePagesByProfessional((current) => {
      const next = buildServicePagesByProfessional(rows, professionalIds, current);
      return next;
    });
  }, [abortPages]);


  const clearServices = useCallback(() => setServicePagesByProfessional({}), []);

  const loadInitialServices = useCallback(async (id, ids) => {
    const rows = ids.length ? await fetchServicesFirstPages({
      businessId: id,
      professionalIds: ids,
      limit: SERVICES_PAGE_SIZE,
    }) : [];
    return { rows, ids };
  }, []);

  const applyInitialServices = useCallback(({ rows, ids }) => {
    applyServiceFirstPages(rows, ids);
  }, [applyServiceFirstPages]);

  return {
    services,
    servicePagesByProfessional,
    loadServicesPage,
    reloadServices,
    loadInitialServices,
    applyInitialServices,
    clearServices,
  };
}
