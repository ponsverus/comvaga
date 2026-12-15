import { useCallback, useRef, useState } from 'react';
import { fetchGallery } from '../api/dashboardGalleryApi';

const GALLERY_PAGE_SIZE = 12;

export function useDashboardGallery({ businessId, loadDataRunRef, runPageRequest, abortPage, reloadLatest }) {
  const [galleryItems, setGalleryItems] = useState([]);
  const [galleryHasMore, setGalleryHasMore] = useState(false);
  const [galleryLoadingMore, setGalleryLoadingMore] = useState(false);
  const [galleryPageFailure, setGalleryPageFailure] = useState(null);
  const galleryPageVersion = useRef(0);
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

  const reloadGallery = useCallback(async (requestedBusinessId, isActive) => {
    const id = requestedBusinessId || businessId;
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
  }, [applyGalleryPage, businessId, reloadLatest]);

  const loadMoreGallery = useCallback(async () => {
    const id = businessId;
    if (!galleryHasMore || galleryPageFailure || !id) return;

    const runId = loadDataRunRef.current;
    const version = galleryPageVersion.current;
    const isCurrent = () => runId === loadDataRunRef.current && version === galleryPageVersion.current;
    const cursor = galleryItems.at(-1) ?? null;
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
  }, [applyGalleryPage, galleryHasMore, galleryItems, galleryPageFailure, businessId, loadDataRunRef, runPageRequest]);


  const clearGallery = useCallback(() => {
    setGalleryItems([]);
    setGalleryHasMore(false);
    setGalleryLoadingMore(false);
  }, []);

  const resetGallery = useCallback(() => {
    clearGallery();
    setGalleryPageFailure(null);
  }, [clearGallery]);

  const loadInitialGallery = useCallback(async (id) => {
    const { data, error } = await fetchGallery(id, { limit: GALLERY_PAGE_SIZE + 1, cursor: null });
    if (error) throw error;
    return data;
  }, []);

  return {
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
  };
}
