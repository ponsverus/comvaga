import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  fetchBusinessBookingAvailability,
  fetchOfficialDate,
  fetchShowcaseReviews,
  fetchShowcaseServicesFirstPages,
  fetchShowcaseServicesPage,
  fetchShowcaseGallery,
  fetchShowcaseBusinessBySlug,
  fetchShowcaseProfessionals,
} from '../api/showcaseApi';
import { getRequestErrorKey } from '../../../utils/requestError';
import { buildServicePagesByProfessional, flattenServicePages, SERVICES_PAGE_SIZE } from '../../../utils/services';

const EMPTY_NOW = { ts: null, dow: 0, date: '', source: 'db', minutes: 0 };
const GALLERY_PAGE_SIZE = 12;
const REVIEWS_PAGE_SIZE = 12;

function getLastItem(rows) {
  return Array.isArray(rows) && rows.length ? rows[rows.length - 1] : null;
}

function getServiceCursor(rows) {
  const last = getLastItem(rows);
  return last ? { effective_price: last.effective_price, name: last.name, id: last.id } : null;
}

export function useShowcaseBootstrap({ slug, rpcSequence, getMsg, authUserId = null, initialBusiness = null }) {
  const [business, setBusiness] = useState(initialBusiness);
  const initialBusinessRef = useRef(initialBusiness);
  const [professionals, setProfessionals] = useState([]);
  const [sectionFailures, setSectionFailures] = useState({});
  const [servicesReady, setServicesReady] = useState(false);
  const [reviewsReady, setReviewsReady] = useState(false);
  const [servicePagesByProfessional, setServicePagesByProfessional] = useState({});
  const services = useMemo(() => flattenServicePages(servicePagesByProfessional), [servicePagesByProfessional]);
  const [reviews, setReviews] = useState([]);
  const [reviewsHasMore, setReviewsHasMore] = useState(false);
  const [reviewsLoadingMore, setReviewsLoadingMore] = useState(false);
  const [galleryItems, setGalleryItems] = useState([]);
  const [galleryHasMore, setGalleryHasMore] = useState(false);
  const [galleryLoadingMore, setGalleryLoadingMore] = useState(false);
  const [billingStatus, setBillingStatus] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [officialTime, setOfficialTime] = useState(() => ({ serverNow: EMPTY_NOW, unavailable: false }));
  const clockRequestRef = useRef(null);
  const loadRunRef = useRef(0);
  const reviewsRefreshRef = useRef(0);
  const pageRequestsRef = useRef({});

  const fetchNowFromDb = useCallback(() => {
    if (clockRequestRef.current) return clockRequestRef.current;

    const request = fetchOfficialDate(rpcSequence)
      .then((payload) => {
        setOfficialTime({ serverNow: payload, unavailable: false });
        return payload;
      })
      .catch((error) => {
        setOfficialTime({ serverNow: EMPTY_NOW, unavailable: true });
        throw error;
      })
      .finally(() => {
        if (clockRequestRef.current === request) clockRequestRef.current = null;
      });
    clockRequestRef.current = request;
    return request;
  }, [rpcSequence]);

  const applyReviewsPage = useCallback((rows, mode = 'replace') => {
    const safeRows = rows || [];
    const visibleRows = safeRows.slice(0, REVIEWS_PAGE_SIZE);
    setReviewsHasMore(safeRows.length > REVIEWS_PAGE_SIZE);

    if (mode === 'append') {
      setReviews((current) => {
        const existingIds = new Set(current.map((item) => item.id));
        return [...current, ...visibleRows.filter((item) => !existingIds.has(item.id))];
      });
      return;
    }

    setReviews(visibleRows);
  }, []);

  const refreshReviews = useCallback(async (businessId) => {
    const runId = loadRunRef.current;
    const requestId = ++reviewsRefreshRef.current;
    const isCurrent = () => runId === loadRunRef.current && requestId === reviewsRefreshRef.current;
    try {
      const [rows, profile] = await Promise.all([
        fetchShowcaseReviews(businessId, { limit: REVIEWS_PAGE_SIZE + 1, cursor: null }),
        fetchShowcaseBusinessBySlug(slug),
      ]);
      if (!isCurrent()) return;
      if (profile?.id === businessId) {
        setBusiness((current) => current?.id === businessId ? {
          ...current, preview_rating: profile.preview_rating, professional_ratings: profile.professional_ratings,
        } : current);
      }
      pageRequestsRef.current.reviews?.abort();
      applyReviewsPage(rows);
    } catch (error) {
      if (isCurrent()) throw error;
    }
  }, [applyReviewsPage, slug]);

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

    setGalleryItems(visibleRows);
  }, []);

  const applyServiceFirstPages = useCallback((rows, professionalIds) => {
    setServicePagesByProfessional((current) => buildServicePagesByProfessional(rows, professionalIds, current));
  }, []);

  const runPageRequest = useCallback(async ({ key, setLoadingMore, run }) => {
    if (pageRequestsRef.current[key]) return null;
    const runId = loadRunRef.current;
    const controller = new AbortController();
    const isCurrent = () => runId === loadRunRef.current && !controller.signal.aborted;
    pageRequestsRef.current[key] = controller;

    try {
      setLoadingMore(true);
      return await run(controller.signal, isCurrent);
    } catch (error) {
      if (!isCurrent()) return null;
      throw error;
    } finally {
      if (pageRequestsRef.current[key] === controller) {
        delete pageRequestsRef.current[key];
        if (runId === loadRunRef.current) setLoadingMore(false);
      }
    }
  }, []);

  const loadPage = useCallback(({ section, request, apply, setLoadingMore }) => runPageRequest({
    key: section,
    setLoadingMore,
    run: async (signal, isCurrent) => {
      const rows = await request(signal);
      if (!isCurrent()) return null;
      apply(rows, 'append');
      return rows.length > 0;
    },
  }), [runPageRequest]);

  const loadServicesPage = useCallback(async (professionalId, page = 0, { force = false } = {}) => {
    if (!professionalId) return [];
    const pageIndex = Math.max(0, Number(page) || 0);
    const currentState = servicePagesByProfessional?.[professionalId] || { pages: {}, totalCount: 0, version: 0 };
    const cached = currentState.pages?.[pageIndex];
    if (cached && !force) return cached;

    return runPageRequest({
      key: `services:${professionalId}`,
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

          const { rows, totalCount: nextTotalCount } = await fetchShowcaseServicesPage(professionalId, {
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
              version: force ? previous.version + 1 : previous.version,
            },
          };
        });
        return targetRows;
      },
    });
  }, [runPageRequest, servicePagesByProfessional]);

  const businessId = business?.id;
  const galleryPageFailed = Boolean(sectionFailures.galleryPage);
  const loadMoreGallery = useCallback(async () => {
    if (!businessId || !galleryHasMore || galleryPageFailed) return;
    const runId = loadRunRef.current;
    const retry = async () => {
      if (runId !== loadRunRef.current) return null;
      const loaded = await loadPage({
        section: 'gallery',
        request: (signal) => fetchShowcaseGallery(businessId, {
          limit: GALLERY_PAGE_SIZE + 1,
          cursor: getLastItem(galleryItems),
          signal,
        }),
        apply: (rows) => {
          applyGalleryPage(rows, 'append');
          setSectionFailures((current) => current.galleryPage ? { ...current, galleryPage: null } : current);
        },
        setLoadingMore: setGalleryLoadingMore,
      });
      return loaded === null ? null : true;
    };

    try {
      await retry();
    } catch (error) {
      if (runId !== loadRunRef.current) return;
      console.warn('Showcase gallery page load error:', error);
      setSectionFailures((current) => ({ ...current, galleryPage: retry }));
    }
  }, [applyGalleryPage, businessId, galleryHasMore, galleryItems, galleryPageFailed, loadPage]);

  const loadMoreReviews = useCallback(async () => {
    if (!businessId || !reviewsHasMore) return null;
    return loadPage({
      section: 'reviews',
      request: (signal) => fetchShowcaseReviews(businessId, {
        limit: REVIEWS_PAGE_SIZE + 1,
        cursor: getLastItem(reviews),
        signal,
      }),
      apply: applyReviewsPage,
      setLoadingMore: setReviewsLoadingMore,
    });
  }, [applyReviewsPage, businessId, loadPage, reviews, reviewsHasMore]);

  const abortPages = useCallback(() => {
    for (const controller of Object.values(pageRequestsRef.current)) controller.abort();
    pageRequestsRef.current = {};
  }, []);

  const resetShowcase = useCallback(() => {
    setBusiness(null);
    setProfessionals([]);
    setServicePagesByProfessional({});
    setServicesReady(false);
    setReviews([]);
    setReviewsReady(false);
    setReviewsHasMore(false);
    setReviewsLoadingMore(false);
    setGalleryItems([]);
    setGalleryHasMore(false);
    setGalleryLoadingMore(false);
    setBillingStatus(null);
    setSectionFailures({});
  }, []);

  const fetchShowcase = useCallback(async () => {
    const runId = ++loadRunRef.current;
    const isCurrent = () => loadRunRef.current === runId;

    const loadSection = (section, request, apply) => {
      const retry = async () => {
        if (!isCurrent()) return null;
        try {
          const result = await request();
          if (!isCurrent()) return null;
          apply(result);
          setSectionFailures((current) => current[section] ? { ...current, [section]: null } : current);
          return true;
        } catch (error) {
          if (!isCurrent()) return null;
          console.warn('Showcase section load error:', section, error);
          return false;
        }
      };

      void retry().then((loaded) => {
        if (loaded === false && isCurrent()) setSectionFailures((current) => ({ ...current, [section]: retry }));
      });
    };

    const watchdog = setTimeout(() => {
      if (!isCurrent()) return;
      loadRunRef.current += 1;
      setLoading(false);
      setError(getMsg('load_timeout', 'Demorou demais para carregar. Tente novamente.'));
    }, 12000);

    const initial = initialBusinessRef.current;
    initialBusinessRef.current = null;
    try {
      const hasInitialProfile = initial?.slug === slug;
      const businessData = hasInitialProfile ? initial : await fetchShowcaseBusinessBySlug(slug);
      if (!isCurrent() || !businessData) return;

      setBusiness(businessData);
      if (hasInitialProfile) {
        fetchShowcaseBusinessBySlug(slug)
          .then((freshProfile) => {
            if (isCurrent() && freshProfile?.id === businessData.id) setBusiness(freshProfile);
          })
          .catch(() => {});
      }

      const businessId = businessData.id;
      if (authUserId) {
        fetchBusinessBookingAvailability(businessId)
          .then((status) => { if (isCurrent()) setBillingStatus(status); })
          .catch(() => { if (isCurrent()) setBillingStatus(null); });
      }

      loadSection('gallery',
        () => fetchShowcaseGallery(businessId, { limit: GALLERY_PAGE_SIZE + 1, cursor: null }),
        applyGalleryPage);
      loadSection('reviews',
        () => fetchShowcaseReviews(businessId, { limit: REVIEWS_PAGE_SIZE + 1, cursor: null }),
        (rows) => {
          applyReviewsPage(rows);
          setReviewsReady(true);
        });
      loadSection('professionals',
        () => fetchShowcaseProfessionals(businessId),
        (rows) => {
          setProfessionals(rows);
          const professionalIds = rows.map(({ id }) => id).filter(Boolean);
          if (!professionalIds.length) {
            setServicesReady(true);
            return;
          }
          loadSection('services',
            () => fetchShowcaseServicesFirstPages(businessId, professionalIds, { limit: SERVICES_PAGE_SIZE }),
            (serviceRows) => {
              applyServiceFirstPages(serviceRows, professionalIds);
              setServicesReady(true);
            });
        });
    } catch (error) {
      if (!isCurrent()) return;
      if (getRequestErrorKey(error) === 'alerts.request_timeout') {
        setError(getMsg('load_timeout', 'Demorou demais para carregar. Tente novamente.'));
      } else {
        console.error('Showcase load error:', error);
        setError(getMsg('load_error', 'Erro ao carregar a vitrine.'));
      }
    } finally {
      clearTimeout(watchdog);
      if (isCurrent()) setLoading(false);
    }
  }, [applyReviewsPage, applyServiceFirstPages, applyGalleryPage, authUserId, getMsg, slug]);

  const [previousSource, setPreviousSource] = useState({ slug, authUserId });
  if (previousSource.slug !== slug || previousSource.authUserId !== authUserId) {
    setPreviousSource({ slug, authUserId });
    resetShowcase();
    setLoading(true);
    setError(null);
  }

  useEffect(() => {
    void fetchShowcase();
    return () => {
      loadRunRef.current += 1;
      abortPages();
    };
  }, [abortPages, fetchShowcase]);

  const loadShowcase = useCallback(() => {
    abortPages();
    resetShowcase();
    setLoading(true);
    setError(null);
    return fetchShowcase();
  }, [abortPages, fetchShowcase, resetShowcase]);

  useEffect(() => {
    fetchNowFromDb().catch(() => {});
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        fetchNowFromDb().catch(() => {});
      }
    }, 300000);
    return () => clearInterval(timer);
  }, [fetchNowFromDb]);

  return {
    business,
    sectionFailures,
    servicesReady,
    reviewsReady,
    professionals,
    services,
    servicePagesByProfessional,
    reviews,
    reviewsHasMore,
    reviewsLoadingMore,
    galleryItems,
    galleryHasMore,
    galleryLoadingMore,
    billingStatus,
    loading,
    error,
    serverNow: officialTime.serverNow,
    clockUnavailable: officialTime.unavailable,
    fetchNowFromDb,
    refreshReviews,
    loadMoreReviews,
    loadMoreGallery,
    loadServicesPage,
    loadShowcase,
  };
}
