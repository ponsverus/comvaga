import { useCallback, useState } from 'react';
import { fetchShowcaseGallery } from '../api/showcaseApi';

const GALLERY_PAGE_SIZE = 12;

export function useShowcaseGallery({ businessId, loadPage, loadRunRef }) {
  const [galleryItems, setGalleryItems] = useState([]);
  const [galleryHasMore, setGalleryHasMore] = useState(false);
  const [galleryLoadingMore, setGalleryLoadingMore] = useState(false);
  const [galleryPageRetry, setGalleryPageRetry] = useState(null);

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

  const resetGallery = useCallback(() => {
    setGalleryItems([]);
    setGalleryHasMore(false);
    setGalleryLoadingMore(false);
    setGalleryPageRetry(null);
  }, []);

  const loadInitialGallery = useCallback((id) => (
    fetchShowcaseGallery(id, { limit: GALLERY_PAGE_SIZE + 1, cursor: null })
  ), []);

  const loadMoreGallery = useCallback(async () => {
    if (!businessId || !galleryHasMore || galleryPageRetry) return;
    const runId = loadRunRef.current;
    const retry = async () => {
      if (runId !== loadRunRef.current) return null;
      const loaded = await loadPage({
        section: 'gallery',
        request: (signal) => fetchShowcaseGallery(businessId, {
          limit: GALLERY_PAGE_SIZE + 1,
          cursor: galleryItems.at(-1) ?? null,
          signal,
        }),
        apply: (rows) => {
          applyGalleryPage(rows, 'append');
          setGalleryPageRetry(null);
        },
        setLoadingMore: setGalleryLoadingMore,
      });
      return loaded === false ? true : loaded;
    };

    try {
      await retry();
    } catch (error) {
      if (runId !== loadRunRef.current) return;
      console.warn('Showcase gallery page load error:', error);
      setGalleryPageRetry(() => retry);
    }
  }, [applyGalleryPage, businessId, galleryHasMore, galleryItems, galleryPageRetry, loadPage, loadRunRef]);

  return {
    galleryItems,
    galleryHasMore,
    galleryLoadingMore,
    galleryPageRetry,
    loadMoreGallery,
    loadInitialGallery,
    applyGalleryPage,
    resetGallery,
  };
}
