import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  fetchAppointmentsBusiness,
  fetchServicesFirstPages,
  fetchServicesPage,
  fetchGallery,
  fetchBusinessById,
  fetchOfficialDate,
  fetchOwnerBusiness,
  fetchPartnerBusinessIds,
  fetchProfessionalsWithStatus,
  fetchTeamProfessionals,
} from '../api/dashboardApi';
import { fetchOwnerBusinessCount } from '../../../entities/business/businessesApi';
import { getRequestErrorKey } from '../../../utils/requestError';
import { isAuthSessionError, signOutLocalSession } from '../../../utils/authSession';
import { buildServicePagesByProfessional, flattenServicePages, SERVICES_PAGE_SIZE } from '../../../entities/service/servicePages';
import { ptBR } from '../../../feedback/messages/ptBR';
import { getAppointmentDate } from '../utils';
import { usePageRequests } from '../../../hooks/usePageRequests';
import { useSectionLoads } from '../../../hooks/useSectionLoads';
import { useDashboardDayRollover } from './useDashboardDayRollover';

const APPOINTMENTS_PAGE_SIZE = 50;
const EMPTY_APPOINTMENT_PAGE = { rows: [], hasMore: false, date: '', version: 0 };
const GALLERY_PAGE_SIZE = 12;
const isServicePageKey = (key) => key.startsWith('services:');
const PARTNER_DASHBOARD_ACCESS_ERROR = {
  type: 'partner_dashboard_access_inactive',
  title: ptBR.dashboard.partner_dashboard_access_inactive.title,
  body: ptBR.dashboard.partner_dashboard_access_inactive.body,
  primaryLabel: ptBR.dashboard.partner_dashboard_access_inactive.buttonText,
  primaryAction: 'partner-business-center',
};

function getLastItem(rows) {
  return Array.isArray(rows) && rows.length ? rows[rows.length - 1] : null;
}

function getServiceCursor(rows) {
  const last = getLastItem(rows);
  return last ? { is_active: last.is_active, price: last.price, id: last.id } : null;
}

function getLastPartnerBusinessId(userId) {
  if (!userId) return null;
  try {
    return window.localStorage?.getItem(`comvaga:last-partner-business:${userId}`) || null;
  } catch {
    return null;
  }
}

function clearLastPartnerBusinessId(userId) {
  if (!userId) return;
  try {
    window.localStorage?.removeItem(`comvaga:last-partner-business:${userId}`);
  } catch {
    return;
  }
}

function isValidPartnerBusinessId(businessId, businessIds) {
  return !!businessId && businessIds.includes(businessId);
}

function isActivePartnerProfessional(professional) {
  return String(professional?.status || '').toLowerCase() === 'active';
}

export function useDashboardBootstrap({
  userId,
  professionalRole,
  locationBusinessId,
  navigate,
  rpcSequence,
  uiAlert,
}) {
  const [partnerProfessional, setPartnerProfessional] = useState(null);
  const [business, setBusiness] = useState(null);
  const [professionals, setProfessionals] = useState([]);
  const [teamProfessionals, setTeamProfessionals] = useState([]);
  const [servicePagesByProfessional, setServicePagesByProfessional] = useState({});
  const services = useMemo(() => flattenServicePages(servicePagesByProfessional), [servicePagesByProfessional]);
  const [appointmentPage, setAppointmentPage] = useState(EMPTY_APPOINTMENT_PAGE);
  const [loadingAppointmentPage, setLoadingAppointmentPage] = useState(null);
  const [galleryItems, setGalleryItems] = useState([]);
  const [galleryHasMore, setGalleryHasMore] = useState(false);
  const [galleryLoadingMore, setGalleryLoadingMore] = useState(false);
  const [galleryPageFailure, setGalleryPageFailure] = useState(null);
  const galleryPageVersion = useRef(0);
  const { runPageRequest, abortPage, abortPages } = usePageRequests();
  const [ownerBusinessCount, setOwnerBusinessCount] = useState(0);
  const [bootstrapState, setBootstrapState] = useState('loading');
  const { sections, loadSection, resetSections } = useSectionLoads();
  const [error, setError] = useState(null);
  const [serverNow, setServerNow] = useState(() => ({ ts: null, dow: 0, date: '', source: 'db', minutes: 0 }));
  const [clockUnavailable, setClockUnavailable] = useState(false);
  const [today, setToday] = useState('');

  const todayRef = useRef('');
  const clockRequestRef = useRef(null);
  const loadDataRunRef = useRef(0);
  const reloadVersionsRef = useRef({ business: 0, gallery: 0 });
  const professionalIdsRef = useRef([]);
  const appointmentScopeRef = useRef(null);
  const appointmentRequestRef = useRef(null);
  const appointmentRequestVersion = useRef(0);
  const appointmentPageVersion = useRef(0);
  const businessId = business?.id;
  const appointments = useMemo(() => {
    if (!today || appointmentPage.date === today) return appointmentPage.rows;
    return appointmentPage.rows.filter(appointment => getAppointmentDate(appointment) >= today);
  }, [appointmentPage, today]);
  const appointmentsHasMore = appointmentPage.date === today && appointmentPage.hasMore;
  const appointmentsLoadingMore = loadingAppointmentPage?.businessId === businessId
    && loadingAppointmentPage?.professionals === professionals && loadingAppointmentPage?.date === today;

  useEffect(() => {
    appointmentScopeRef.current = { businessId, professionals };
    return () => { appointmentScopeRef.current = null; };
  }, [businessId, professionals]);

  const handleAuthSessionLost = useCallback(async () => {
    await signOutLocalSession();
    setError(ptBR.dashboard.inline_errors.session_expired);
    setBootstrapState('error');
    navigate('/login', { replace: true });
  }, [navigate]);

  const fetchNowFromDb = useCallback(() => {
    if (clockRequestRef.current) return clockRequestRef.current;

    const request = fetchOfficialDate(rpcSequence)
      .then((payload) => {
        const date = String(payload.date || '');
        todayRef.current = date;
        setServerNow({ ...payload, receivedAt: Date.now() });
        setToday(date);
        setClockUnavailable(false);
        return date;
      })
      .catch((error) => {
        if (!isAuthSessionError(error)) setClockUnavailable(true);
        throw error;
      })
      .finally(() => { clockRequestRef.current = null; });

    clockRequestRef.current = request;
    return request;
  }, [rpcSequence]);

  const refreshClock = useCallback(async () => {
    try {
      await fetchNowFromDb();
    } catch (error) {
      if (!isAuthSessionError(error)) throw error;
      await handleAuthSessionLost();
    }
  }, [fetchNowFromDb, handleAuthSessionLost]);

  useDashboardDayRollover({ serverNow, enabled: bootstrapState === 'ready', refreshClock });

  const reloadLatest = useCallback(async (section, { isActive, read, apply }) => {
    if (isActive?.() === false) return null;
    const runId = loadDataRunRef.current;
    const version = ++reloadVersionsRef.current[section];
    const isCurrent = () => runId === loadDataRunRef.current
      && version === reloadVersionsRef.current[section] && isActive?.() !== false;

    // null discards a superseded read without showing a Feedback result.
    try {
      const data = await read();
      if (!isCurrent()) return null;
      if (data == null) return false;
      apply(data);
      return true;
    } catch (error) {
      if (!isCurrent()) return null;
      throw error;
    }
  }, []);

  const reloadBusiness = useCallback(async (businessId, isActive) => {
    const id = businessId || business?.id;
    if (!id) return false;
    return reloadLatest('business', {
      isActive,
      read: () => fetchBusinessById(id),
      apply: setBusiness,
    });
  }, [business?.id, reloadLatest]);

  const scopeProfessionals = useCallback((allProfessionals, businessOwnerId) => {
    const ownerContext = businessOwnerId === userId;
    const scoped = ownerContext
      ? allProfessionals
      : allProfessionals.filter((item) => item.user_id === userId && isActivePartnerProfessional(item));
    return {
      scoped,
      partner: ownerContext ? null : (scoped[0] || null),
    };
  }, [userId]);

  const reloadProfessionals = useCallback(async (businessId, businessOwnerId = business?.owner_id, isActive) => {
    const id = businessId || business?.id;
    if (!id) return false;
    if (isActive?.() === false) return null;
    const runId = loadDataRunRef.current;
    const [allProfessionals, equipe] = await Promise.all([
      fetchProfessionalsWithStatus(id),
      businessOwnerId === userId ? Promise.resolve([]) : fetchTeamProfessionals(id),
    ]);
    if (runId !== loadDataRunRef.current || isActive?.() === false) return null;
    const { scoped, partner } = scopeProfessionals(allProfessionals, businessOwnerId);
    professionalIdsRef.current = scoped.map(({ id }) => id);
    setProfessionals(scoped);
    setTeamProfessionals(partner ? equipe : []);
    setPartnerProfessional(partner);
    return scoped;
  }, [business?.id, business?.owner_id, scopeProfessionals, userId]);

  const loadServicesPage = useCallback(async (professionalId, page = 0, { force = false } = {}) => {
    const id = business?.id;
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
  }, [runPageRequest, servicePagesByProfessional, business?.id]);

  const reloadServices = useCallback(async (businessId, professionalIds, isActive) => {
    if (isActive?.() === false) return null;
    const id = businessId || business?.id;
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
  }, [abortPage, abortPages, business?.id, professionals]);

  const applyServiceFirstPages = useCallback((rows, professionalIds) => {
    abortPages(isServicePageKey);
    setServicePagesByProfessional((current) => {
      const next = buildServicePagesByProfessional(rows, professionalIds, current);
      return next;
    });
  }, [abortPages]);

  const applyAppointmentsFirstPage = useCallback((rows, date, version) => {
    if (version < appointmentPageVersion.current) return true;
    appointmentPageVersion.current = version;
    setAppointmentPage({
      date,
      version,
      rows: rows.slice(0, APPOINTMENTS_PAGE_SIZE),
      hasMore: rows.length > APPOINTMENTS_PAGE_SIZE,
    });
    return true;
  }, []);

  const applyAppointmentStatus = useCallback((appointmentId, status) => {
    const version = ++appointmentRequestVersion.current;
    appointmentPageVersion.current = version;
    setAppointmentPage((current) => ({
      ...current,
      version,
      rows: current.rows.map((row) => row.id === appointmentId ? { ...row, status } : row),
    }));
  }, []);

  const reloadAppointments = useCallback(async ({ isActive = () => true, changedAt } = {}) => {
    const scope = appointmentScopeRef.current;
    const date = todayRef.current;
    if (!isActive() || !businessId || !date || scope?.businessId !== businessId
      || !scope.professionals.length) return false;

    const previous = appointmentRequestRef.current;
    // A read started after this write can also refresh the list for that action.
    if (changedAt !== undefined && previous?.scope === scope && previous.date === date
      && previous.startedAt > changedAt) {
      const refreshed = await previous.promise.catch(() => false);
      if (refreshed && isActive() && scope === appointmentScopeRef.current && date === todayRef.current) return true;
      if (!isActive() || scope !== appointmentScopeRef.current || date !== todayRef.current) return false;
    }

    const request = { scope, date, startedAt: performance.now() };
    const version = ++appointmentRequestVersion.current;
    appointmentRequestRef.current = request;
    request.promise = fetchAppointmentsBusiness({
      businessId,
      professionalIds: scope.professionals.map(({ id }) => id),
      startDate: date,
      limit: APPOINTMENTS_PAGE_SIZE + 1,
      cursor: null,
    }).then((rows) => {
      if (appointmentScopeRef.current !== scope || todayRef.current !== date || !isActive()) return false;
      return applyAppointmentsFirstPage(rows, date, version);
    });
    return request.promise;
  }, [applyAppointmentsFirstPage, businessId]);

  const loadMoreAppointments = useCallback(async () => {
    const scope = appointmentScopeRef.current;
    const date = todayRef.current;
    if (appointmentsLoadingMore || !appointmentPage.hasMore || !businessId
      || !professionals.length || appointmentPage.date !== date
      || appointmentPage.version !== appointmentPageVersion.current) return;

    const pageVersion = appointmentPage.version;
    const page = { businessId, professionals, date };
    try {
      setLoadingAppointmentPage(page);
      const cursor = getLastItem(appointmentPage.rows);
      const rows = await fetchAppointmentsBusiness({
        businessId,
        professionalIds: professionals.map(({ id }) => id),
        startDate: date,
        limit: APPOINTMENTS_PAGE_SIZE + 1,
        cursor,
      });
      if (appointmentScopeRef.current !== scope || todayRef.current !== date
        || appointmentPageVersion.current !== pageVersion) return;

      const visibleRows = rows.slice(0, APPOINTMENTS_PAGE_SIZE);
      setAppointmentPage((current) => {
        const existingIds = new Set(current.rows.map((item) => item.id));
        return {
          ...current,
          rows: [...current.rows, ...visibleRows.filter((item) => !existingIds.has(item.id))],
          hasMore: rows.length > APPOINTMENTS_PAGE_SIZE,
        };
      });
    } finally {
      setLoadingAppointmentPage((current) => current === page ? null : current);
    }
  }, [appointmentPage, appointmentsLoadingMore, businessId, professionals]);

  const applyGalleryPage = useCallback((rows, mode = 'replace') => {
    const safeRows = rows || [];
    const visibleRows = safeRows.slice(0, GALLERY_PAGE_SIZE);
    setGalleryHasMore(safeRows.length > GALLERY_PAGE_SIZE);

    if (mode === 'append') {
      setGalleryItems((current) => {
        const existingIds = new Set(current.map((item) => item.id));
        return [...current, ...visibleRows.filter((item) => !existingIds.has(item.id))];
      });
      return;
    }

    abortPage('gallery');
    galleryPageVersion.current += 1;
    setGalleryPageFailure(null);
    setGalleryItems(visibleRows);
  }, [abortPage]);

  const reloadGallery = useCallback(async (businessId, isActive) => {
    const id = businessId || business?.id;
    if (!id) return false;
    return reloadLatest('gallery', {
      isActive,
      read: async () => {
        const { data, error } = await fetchGallery(id, { limit: GALLERY_PAGE_SIZE + 1, cursor: null });
        if (error) throw error;
        return data || [];
      },
      apply: applyGalleryPage,
    });
  }, [applyGalleryPage, business?.id, reloadLatest]);

  const loadMoreGallery = useCallback(async () => {
    const id = business?.id;
    if (!galleryHasMore || galleryPageFailure || !id) return;

    const runId = loadDataRunRef.current;
    const version = galleryPageVersion.current;
    const isCurrent = () => runId === loadDataRunRef.current && version === galleryPageVersion.current;
    const cursor = getLastItem(galleryItems);
    const retry = () => runPageRequest({
      key: 'gallery',
      isActive: isCurrent,
      setLoadingMore: setGalleryLoadingMore,
      run: async (signal, isCurrentRequest) => {
        const { data, error } = await fetchGallery(id, {
          limit: GALLERY_PAGE_SIZE + 1,
          cursor,
          signal,
        });
        if (!isCurrentRequest()) return null;
        if (error) throw error;
        applyGalleryPage(data, 'append');
        setGalleryPageFailure(null);
        return true;
      },
    });

    try {
      await retry();
    } catch {
      if (isCurrent()) setGalleryPageFailure({ status: 'failed', sequence: Symbol(), retry, isCurrent });
    }
  }, [applyGalleryPage, galleryHasMore, galleryItems, galleryPageFailure, business?.id, runPageRequest]);

  const loadData = useCallback(async (dataRef) => {
    if (!userId) {
      setError(ptBR.dashboard.inline_errors.session_invalid);
      setBootstrapState('error');
      return;
    }

    const runId = ++loadDataRunRef.current;
    abortPages();
    let sessionLost = false;
    const isCurrentRun = () => loadDataRunRef.current === runId && !sessionLost;
    const handleSectionError = (error) => {
      if (!isAuthSessionError(error)) return false;
      sessionLost = true;
      void handleAuthSessionLost();
      return true;
    };
    const loadOptions = { isActive: isCurrentRun, handleError: handleSectionError };
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

    setBootstrapState('loading');
    resetSections();
    professionalIdsRef.current = [];
    appointmentRequestRef.current = null;
    setLoadingAppointmentPage(null);
    setError(null);
    setPartnerProfessional(null);
    setBusiness(null);
    setProfessionals([]);
    setTeamProfessionals([]);
    setServicePagesByProfessional({});
    setAppointmentPage(EMPTY_APPOINTMENT_PAGE);
    setGalleryItems([]);
    setGalleryHasMore(false);
    setGalleryLoadingMore(false);
    setGalleryPageFailure(null);

    try {
      const totalOwnerBusinesses = await fetchOwnerBusinessCount(userId);
      if (!isCurrentRun()) return;
      setOwnerBusinessCount(totalOwnerBusinesses);

      const resolveBusinessData = async () => {
        if (locationBusinessId) return fetchBusinessById(locationBusinessId);

        if (totalOwnerBusinesses > 0) {
          if (totalOwnerBusinesses > 1) {
            navigate('/selecionar-negocio', { replace: true });
            return '__redirect__';
          }
          return fetchOwnerBusiness(userId);
        }

        const businessIds = await fetchPartnerBusinessIds(userId);
        const savedBusinessId = getLastPartnerBusinessId(userId);
        const selectedBusinessId = isValidPartnerBusinessId(locationBusinessId, businessIds)
          ? locationBusinessId
          : isValidPartnerBusinessId(savedBusinessId, businessIds)
            ? savedBusinessId
            : businessIds[0];

        if (selectedBusinessId) return fetchBusinessById(selectedBusinessId);
        if (professionalRole === 'partner') {
          clearLastPartnerBusinessId(userId);
          setError(PARTNER_DASHBOARD_ACCESS_ERROR);
          setBootstrapState('error');
          return '__redirect__';
        }
        navigate('/conta-profissional', { replace: true });
        return '__redirect__';
      };

      let businessData = null;
      for (const delay of [0, 120, 320]) {
        if (delay) await wait(delay);
        businessData = await resolveBusinessData();
        if (businessData === '__redirect__') return;
        if (businessData) break;
      }

      if (!isCurrentRun()) return;
      if (!businessData) {
        if (professionalRole === 'partner') {
          clearLastPartnerBusinessId(userId);
          setError(PARTNER_DASHBOARD_ACCESS_ERROR);
        } else {
          setError(ptBR.dashboard.inline_errors.no_businesses);
        }
        setBootstrapState('error');
        return;
      }

      const isBusinessOwner = businessData.owner_id === userId;
      const allProfessionals = await fetchProfessionalsWithStatus(businessData.id);
      if (!isCurrentRun()) return;

      const { scoped: scopedProfs, partner: currentProfessional } = scopeProfessionals(allProfessionals, businessData.owner_id);
      if (!isBusinessOwner && !isActivePartnerProfessional(currentProfessional)) {
        setBusiness(null);
        setPartnerProfessional(null);
        setProfessionals([]);
        setTeamProfessionals([]);
        setServicePagesByProfessional({});
        setAppointmentPage(EMPTY_APPOINTMENT_PAGE);
        setGalleryItems([]);
        setGalleryHasMore(false);
        setGalleryLoadingMore(false);
        clearLastPartnerBusinessId(userId);
        setError(professionalRole === 'partner' ? PARTNER_DASHBOARD_ACCESS_ERROR : ptBR.dashboard.inline_errors.business_access_denied);
        setBootstrapState('error');
        return;
      }

      setBusiness(businessData);
      setPartnerProfessional(currentProfessional);
      professionalIdsRef.current = scopedProfs.map(({ id }) => id);
      setProfessionals(scopedProfs);
      if (isBusinessOwner) {
        loadSection('gallery', {
          ...loadOptions,
          load: async () => {
            const { data, error } = await fetchGallery(businessData.id, { limit: GALLERY_PAGE_SIZE + 1, cursor: null });
            if (error) throw error;
            return data;
          },
          apply: applyGalleryPage,
        });
      } else {
        loadSection('professionals', {
          ...loadOptions,
          load: () => fetchTeamProfessionals(businessData.id),
          apply: setTeamProfessionals,
        });
      }

      loadSection('services', {
        ...loadOptions,
        load: async () => {
          const ids = professionalIdsRef.current;
          const rows = ids.length ? await fetchServicesFirstPages({
            businessId: businessData.id,
            professionalIds: ids,
            limit: SERVICES_PAGE_SIZE,
          }) : [];
          return { rows, ids };
        },
        apply: ({ rows, ids }) => applyServiceFirstPages(rows, ids),
      });
      loadSection('appointments', {
        ...loadOptions,
        load: async () => {
          const date = todayRef.current || (typeof dataRef === 'string' ? dataRef : '');
          const version = ++appointmentRequestVersion.current;
          const ids = professionalIdsRef.current;
          const rows = date && ids.length ? await fetchAppointmentsBusiness({
            businessId: businessData.id,
            professionalIds: ids,
            startDate: date,
            limit: APPOINTMENTS_PAGE_SIZE + 1,
            cursor: null,
          }) : [];
          return { rows, date, version };
        },
        apply: ({ rows, date, version }) => {
          if (date === todayRef.current) applyAppointmentsFirstPage(rows, date, version);
        },
      });
      setBootstrapState('ready');
    } catch (e) {
      if (!isCurrentRun()) return;
      if (isAuthSessionError(e)) {
        await handleAuthSessionLost();
        return;
      }

      const requestKey = getRequestErrorKey(e);
      if (requestKey === 'alerts.request_timeout') {
        setError(ptBR.dashboard.inline_errors.bootstrap_load_timeout);
        uiAlert(requestKey, 'warning');
      } else if (requestKey === 'alerts.rate_limit_exceeded') {
        setError(ptBR.alerts.rate_limit_exceeded.body);
        uiAlert(requestKey, 'warning');
      } else {
        console.error('Dashboard bootstrap error:', e);
        setError(ptBR.dashboard.inline_errors.bootstrap_load_unexpected);
      }
      setBootstrapState('error');
    }
  }, [abortPages, applyAppointmentsFirstPage, applyServiceFirstPages, applyGalleryPage, handleAuthSessionLost, loadSection, locationBusinessId, navigate, professionalRole, resetSections, scopeProfessionals, uiAlert, userId]);

  const reloadFull = useCallback(async () => {
    try {
      const data = await fetchNowFromDb();
      await loadData(data);
    } catch (error) {
      if (isAuthSessionError(error)) {
        await handleAuthSessionLost();
        return;
      }
      await loadData('');
    }
  }, [fetchNowFromDb, handleAuthSessionLost, loadData]);

  useEffect(() => {
    let active = true;
    if (!userId) return () => { active = false; };

    (async () => {
      try {
        const data = await fetchNowFromDb();
        if (active) await loadData(data);
      } catch (error) {
        if (!active) return;
        if (isAuthSessionError(error)) {
          await handleAuthSessionLost();
          return;
        }
        await loadData('');
      }
    })();

    return () => {
      active = false;
      loadDataRunRef.current += 1;
      abortPages();
    };
  }, [abortPages, userId, fetchNowFromDb, handleAuthSessionLost, loadData]);

  return {
    partnerProfessional,
    setPartnerProfessional,
    business,
    setBusiness,
    professionals,
    teamProfessionals,
    setProfessionals,
    services,
    servicePagesByProfessional,
    appointments,
    appointmentsHasMore,
    appointmentsLoadingMore,
    galleryItems,
    setGalleryItems,
    galleryHasMore,
    galleryLoadingMore,
    galleryPageFailure,
    ownerBusinessCount,
    bootstrapState,
    sections,
    error,
    serverNow,
    clockUnavailable,
    setServerNow,
    today,
    setToday,
    fetchNowFromDb,
    reloadBusiness,
    reloadProfessionals,
    reloadServices,
    loadServicesPage,
    reloadAppointments,
    applyAppointmentStatus,
    loadMoreAppointments,
    loadMoreGallery,
    reloadGallery,
    loadData,
    reloadFull,
  };
}
