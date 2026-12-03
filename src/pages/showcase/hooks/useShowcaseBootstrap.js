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

  const loadServicesPage = useCallback(async (professionalId, page = 0, { force = false } = {}) => {
    if (!professionalId) return [];
    const pageIndex = Math.max(0, Number(page) || 0);
    const currentState = servicePagesByProfessional?.[professionalId] || { pages: {}, totalCount: 0, version: 0 };
    const cached = currentState.pages?.[pageIndex];
    if (cached && !force) return cached;

    setServicePagesByProfessional((current) => ({
      ...current,
      [professionalId]: {
        ...(current[professionalId] || { pages: {}, totalCount: 0, version: 0 }),
        loadingPage: pageIndex,
      },
    }));

    try {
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
        });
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
    } catch (error) {
      setServicePagesByProfessional((current) => {
        const previous = current[professionalId] || { pages: {}, totalCount: 0, version: 0 };
        return {
          ...current,
          [professionalId]: {
            ...previous,
            loadingPage: null,
          },
        };
      });
      throw error;
    }
  }, [servicePagesByProfessional]);

  const refreshReviews = useCallback(async (businessId) => {
    const [deps, profile] = await Promise.all([
      fetchShowcaseReviews(businessId, { limit: REVIEWS_PAGE_SIZE + 1, cursor: null }),
      fetchShowcaseBusinessBySlug(slug),
    ]);
    if (profile?.id === businessId) {
      setBusiness((current) => current?.id === businessId ? {
        ...current, preview_rating: profile.preview_rating, professional_ratings: profile.professional_ratings,
      } : current);
    }
    const visibleRows = deps.slice(0, REVIEWS_PAGE_SIZE);
    setReviews(visibleRows);
    setReviewsHasMore(deps.length > REVIEWS_PAGE_SIZE);
    return visibleRows;
  }, [slug]);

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

  const loadMoreGallery = useCallback(async () => {
    if (!business?.id || galleryLoadingMore || !galleryHasMore) return;

    try {
      setGalleryLoadingMore(true);
      const rows = await fetchShowcaseGallery(business.id, {
        limit: GALLERY_PAGE_SIZE + 1,
        cursor: getLastItem(galleryItems),
      });
      applyGalleryPage(rows, 'append');
    } finally {
      setGalleryLoadingMore(false);
    }
  }, [applyGalleryPage, galleryHasMore, galleryItems, galleryLoadingMore, business?.id]);

  const loadMoreReviews = useCallback(async () => {
    if (!business?.id || reviewsLoadingMore || !reviewsHasMore) return;

    try {
      setReviewsLoadingMore(true);
      const rows = await fetchShowcaseReviews(business.id, {
        limit: REVIEWS_PAGE_SIZE + 1,
        cursor: getLastItem(reviews),
      });
      applyReviewsPage(rows, 'append');
      return rows.slice(0, REVIEWS_PAGE_SIZE).length > 0;
    } finally {
      setReviewsLoadingMore(false);
    }
  }, [applyReviewsPage, reviews, reviewsHasMore, reviewsLoadingMore, business?.id]);

  const fetchShowcase = useCallback(() => {
    const runId = loadRunRef.current + 1;
    loadRunRef.current = runId;
    const watchdog = setTimeout(() => {
      if (loadRunRef.current !== runId) return;
      setLoading(false);
      setError(getMsg('load_timeout', 'Demorou demais para carregar. Tente novamente.'));
    }, 12000);

    const initial = initialBusinessRef.current;
    initialBusinessRef.current = null;
    const businessRequest = initial?.slug === slug
      ? Promise.resolve(initial)
      : fetchShowcaseBusinessBySlug(slug);

    return businessRequest.then(async (businessData) => {
      if (loadRunRef.current !== runId) return;
      if (!businessData) {
        setBusiness(null);
        setProfessionals([]);
        setServicePagesByProfessional({});
        setReviews([]);
        setReviewsHasMore(false);
        setReviewsLoadingMore(false);
        setGalleryItems([]);
        setGalleryHasMore(false);
        setGalleryLoadingMore(false);
        setBillingStatus(null);
        return;
      }

      setBusiness(businessData);
      if (initial?.slug === slug) {
        fetchShowcaseBusinessBySlug(slug)
          .then((freshProfile) => {
            if (loadRunRef.current === runId && freshProfile?.id === businessData.id) {
              setBusiness(freshProfile);
            }
          })
          .catch(() => {});
      }
      if (authUserId) {
        fetchBusinessBookingAvailability(businessData.id)
          .then((status) => {
            if (loadRunRef.current === runId) setBillingStatus(status);
          })
          .catch(() => {
            if (loadRunRef.current === runId) setBillingStatus(null);
          });
      } else {
        setBillingStatus(null);
      }

      const profs = await fetchShowcaseProfessionals(businessData.id);
      if (loadRunRef.current !== runId) return;
      setProfessionals(profs);

      const professionalIds = profs.map((p) => p.id).filter(Boolean);
      const [serviceRows, galleryData, deps] = await Promise.all([
        fetchShowcaseServicesFirstPages(businessData.id, professionalIds, {
          limit: SERVICES_PAGE_SIZE,
        }),
        fetchShowcaseGallery(businessData.id, { limit: GALLERY_PAGE_SIZE + 1, cursor: null }),
        fetchShowcaseReviews(businessData.id, { limit: REVIEWS_PAGE_SIZE + 1, cursor: null }),
      ]);
      if (loadRunRef.current !== runId) return;

      applyServiceFirstPages(serviceRows, professionalIds);
      applyGalleryPage(galleryData);
      applyReviewsPage(deps);
    }).catch((e) => {
      if (loadRunRef.current !== runId) return;
      const requestKey = getRequestErrorKey(e);
      if (requestKey === 'alerts.request_timeout') {
        setError(getMsg('load_timeout', 'Demorou demais para carregar. Tente novamente.'));
      } else {
        console.error('Showcase load error:', e);
        setError(getMsg('load_error', 'Erro ao carregar a vitrine.'));
      }
      setBusiness(null);
      setProfessionals([]);
      setServicePagesByProfessional({});
      setReviews([]);
      setReviewsHasMore(false);
      setReviewsLoadingMore(false);
      setGalleryItems([]);
      setGalleryHasMore(false);
      setGalleryLoadingMore(false);
      setBillingStatus(null);
    }).finally(() => {
      clearTimeout(watchdog);
      if (loadRunRef.current === runId) {
        setLoading(false);
      }
    });
  }, [applyReviewsPage, applyServiceFirstPages, applyGalleryPage, authUserId, getMsg, slug]);

  const [previousSource, setPreviousSource] = useState({ slug, authUserId });
  if (previousSource.slug !== slug || previousSource.authUserId !== authUserId) {
    setPreviousSource({ slug, authUserId });
    setLoading(true);
    setError(null);
  }

  useEffect(() => {
    void fetchShowcase();
    return () => { loadRunRef.current += 1; };
  }, [fetchShowcase]);

  const loadShowcase = useCallback(() => {
    setLoading(true);
    setError(null);
    return fetchShowcase();
  }, [fetchShowcase]);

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
