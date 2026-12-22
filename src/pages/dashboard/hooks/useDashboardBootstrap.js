import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isAcceptedProfessional } from '../../../entities/professional/professionalStatus';
import { fetchBusinessById, fetchOwnerBusiness, fetchPartnerBusinessIds } from '../api/dashboardBusinessApi';
import { fetchProfessionalsWithStatus, fetchTeamProfessionals } from '../api/dashboardProfessionalsApi';
import { fetchOwnerBusinessCount } from '../../../entities/business/businessesApi';
import { getRequestErrorKey } from '../../../shared/lib/errors/requestError';
import { isAuthSessionError, signOutLocalSession } from '../../../shared/lib/auth/authSession';
import { ptBR } from '../../../feedback/messages/ptBR';
import { usePageRequests } from '../../../shared/hooks/usePageRequests';
import { useSectionLoads } from '../../../shared/hooks/useSectionLoads';
import { useDashboardClock } from './useDashboardClock';
import { useDashboardAppointments } from './useDashboardAppointments';
import { useDashboardGallery } from './useDashboardGallery';
import { useDashboardServices } from './useDashboardServices';

const PARTNER_DASHBOARD_ACCESS_ERROR = {
  type: 'partner_dashboard_access_inactive',
  title: ptBR.dashboard.partner_dashboard_access_inactive.title,
  body: ptBR.dashboard.partner_dashboard_access_inactive.body,
  primaryLabel: ptBR.dashboard.partner_dashboard_access_inactive.buttonText,
  primaryAction: 'partner-business-center',
};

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
  const serviceProfessionals = useMemo(() => professionals.filter(isAcceptedProfessional), [professionals]);
  const [teamProfessionals, setTeamProfessionals] = useState([]);
  const { runPageRequest, abortPage, abortPages } = usePageRequests();
  const [ownerBusinessCount, setOwnerBusinessCount] = useState(0);
  const [bootstrapState, setBootstrapState] = useState('loading');
  const { sections, loadSection, resetSections } = useSectionLoads();
  const [error, setError] = useState(null);
  const loadDataRunRef = useRef(0);
  const reloadVersionsRef = useRef({ business: 0, gallery: 0 });
  const professionalsRef = useRef([]);
  const handleAuthSessionLost = useCallback(async () => {
    await signOutLocalSession();
    setError(ptBR.dashboard.inline_errors.session_expired);
    setBootstrapState('error');
    navigate('/login', { replace: true });
  }, [navigate]);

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

  const {
    serverNow,
    setServerNow,
    clockUnavailable,
    today,
    todayRef,
    setToday,
    fetchNowFromDb,
  } = useDashboardClock({ rpcSequence, enabled: bootstrapState === 'ready', handleAuthSessionLost });

  const businessId = business?.id;
  const {
    appointments,
    appointmentsHasMore,
    appointmentsLoadingMore,
    reloadAppointments,
    applyAppointmentStatus,
    loadMoreAppointments,
    loadInitialAppointments,
    applyInitialAppointments,
    clearAppointmentPage,
    resetAppointmentRequests,
  } = useDashboardAppointments({ businessId, professionals, today, todayRef });

  const {
    galleryItems,
    setGalleryItems,
    galleryHasMore,
    galleryLoadingMore,
    galleryPageFailure,
    loadMoreGallery,
    reloadGallery,
    applyGalleryPage,
    loadInitialGallery,
    clearGallery,
    resetGallery,
  } = useDashboardGallery({ businessId, loadDataRunRef, runPageRequest, abortPage, reloadLatest });

  const {
    services,
    servicePagesByProfessional,
    loadServicesPage,
    reloadServices,
    loadInitialServices,
    applyInitialServices,
    clearServices,
  } = useDashboardServices({ businessId, professionals: serviceProfessionals, loadDataRunRef, runPageRequest, abortPage, abortPages });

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
    professionalsRef.current = scoped;
    setProfessionals(scoped);
    setTeamProfessionals(partner ? equipe : []);
    setPartnerProfessional(partner);
    return scoped;
  }, [business?.id, business?.owner_id, scopeProfessionals, userId]);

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
    professionalsRef.current = [];
    resetAppointmentRequests();
    setError(null);
    setPartnerProfessional(null);
    setBusiness(null);
    setProfessionals([]);
    setTeamProfessionals([]);
    clearServices();
    clearAppointmentPage();
    resetGallery();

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
        clearServices();
        clearAppointmentPage();
        clearGallery();
        clearLastPartnerBusinessId(userId);
        setError(professionalRole === 'partner' ? PARTNER_DASHBOARD_ACCESS_ERROR : ptBR.dashboard.inline_errors.business_access_denied);
        setBootstrapState('error');
        return;
      }

      setBusiness(businessData);
      setPartnerProfessional(currentProfessional);
      professionalsRef.current = scopedProfs;
      setProfessionals(scopedProfs);
      if (isBusinessOwner) {
        loadSection('gallery', {
          ...loadOptions,
          load: () => loadInitialGallery(businessData.id),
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
        load: () => loadInitialServices(businessData.id, professionalsRef.current.filter(isAcceptedProfessional).map(({ id }) => id)),
        apply: applyInitialServices,
      });
      loadSection('appointments', {
        ...loadOptions,
        load: () => loadInitialAppointments(businessData.id, professionalsRef.current.map(({ id }) => id), dataRef),
        apply: applyInitialAppointments,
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
  }, [
    abortPages, applyInitialAppointments, applyGalleryPage, applyInitialServices, clearAppointmentPage,
    clearGallery, clearServices, handleAuthSessionLost, loadInitialAppointments, loadInitialGallery,
    loadInitialServices, loadSection, locationBusinessId, navigate, professionalRole, resetAppointmentRequests,
    resetGallery, resetSections, scopeProfessionals, uiAlert, userId,
  ]);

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
    serviceProfessionals,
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
