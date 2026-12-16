import { useCallback, useEffect, useRef, useState } from 'react';
import { setFavorite } from '../../../features/favorites/favorites';
import { usePageRequests } from '../../../shared/hooks/usePageRequests';
import { isRateLimitError } from '../../../shared/lib/errors/errorUtils';
import { fetchClientFavorites } from '../api/clientAreaApi';
import { PAGE_SIZE, getHasMoreRows, getVisiblePageRows, mergeById } from '../activityPagination';

export function useClientFavorites({ clientId, clientIdRef, uiAlert }) {
  const [favorites, setFavorites] = useState([]);
  const [favoritesHasMore, setFavoritesHasMore] = useState(false);
  const [favoritesLoadingClient, setFavoritesLoadingClient] = useState(null);
  const favoritesLoadingMore = Boolean(clientId && favoritesLoadingClient === clientId);
  const [favoritesPageFailure, setFavoritesPageFailure] = useState(null);
  const favoritesPageVersion = useRef(0);
  const { runPageRequest, abortPages } = usePageRequests();
  const [removingFavoriteId, setRemovingFavoriteId] = useState(null);
  const removingFavoriteRef = useRef(false);

  useEffect(() => () => {
    favoritesPageVersion.current += 1;
    abortPages();
  }, [abortPages, clientId]);

  const fetchFavorites = useCallback(async ({ cursor = null, limit = PAGE_SIZE, clientId: clientIdParam, signal } = {}) => {
    const data = await fetchClientFavorites({
      clientId: clientIdParam,
      limit,
      cursor,
      signal,
    });
    return (data || []).map(f => ({
      id: f.id,
      created_at: f.created_at,
      type: f.favorite_type,
      targetId: f.favorite_type === 'business' ? f.business_id : f.professional_id,
      businesses: f.favorite_type === 'business' && f.business_name
        ? { name: f.business_name, slug: f.business_slug, logo_path: f.business_logo_path, business_type: f.business_type }
        : null,
      professionals: f.favorite_type === 'professional' && f.professional_name
        ? { name: f.professional_name, businesses: f.professional_business_slug ? { slug: f.professional_business_slug } : null }
        : null,
    }));
  }, []);

  const resetFavoritePagination = useCallback(() => {
    favoritesPageVersion.current += 1;
    abortPages();
    setFavoritesLoadingClient(null);
    setFavoritesPageFailure(null);
  }, [abortPages]);

  const applyInitialFavorites = useCallback((rows) => {
    resetFavoritePagination();
    setFavorites(getVisiblePageRows(rows));
    setFavoritesHasMore(getHasMoreRows(rows));
  }, [resetFavoritePagination]);

  const clearFavorites = useCallback(() => {
    resetFavoritePagination();
    setFavorites([]);
    setFavoritesHasMore(false);
  }, [resetFavoritePagination]);

  const removeFavorite = async (favoriteId) => {
    if (!clientId || removingFavoriteRef.current) return;
    const favorite = favorites.find((item) => item.id === favoriteId);
    if (!favorite) return;
    try {
      removingFavoriteRef.current = true;
      setRemovingFavoriteId(favoriteId);
      await setFavorite({ type: favorite.type, targetId: favorite.targetId, favorite: false });
      setFavorites(prev => prev.filter(f => f.id !== favoriteId));
      uiAlert('clientArea.favorite_removed', 'success');
    } catch (error) {
      if (isRateLimitError(error)) {
        uiAlert('alerts.rate_limit_exceeded', 'warning');
        return;
      }
      uiAlert('clientArea.favorite_remove_error', 'error');
    } finally {
      removingFavoriteRef.current = false;
      setRemovingFavoriteId(null);
    }
  };

  const loadMoreFavorites = async () => {
    if (!clientId || !favoritesHasMore) return;

    const version = favoritesPageVersion.current;
    const isCurrent = () => clientIdRef.current === clientId && version === favoritesPageVersion.current;
    const cursor = favorites.at(-1);
    const retry = () => runPageRequest({
      key: 'favorites',
      isActive: isCurrent,
      setLoadingMore: (loading) => setFavoritesLoadingClient(loading ? clientId : null),
      run: async (signal, isCurrentRequest) => {
        const rows = await fetchFavorites({ clientId, cursor, limit: PAGE_SIZE + 1, signal });
        if (!isCurrentRequest()) return null;
        setFavorites((current) => mergeById(current, getVisiblePageRows(rows)));
        setFavoritesHasMore(getHasMoreRows(rows));
        setFavoritesPageFailure(null);
        return true;
      },
    });

    try {
      await retry();
    } catch {
      if (isCurrent()) setFavoritesPageFailure({ status: 'failed', sequence: Symbol(), retry, isCurrent });
    }
  };

  return {
    favorites,
    favoritesHasMore,
    favoritesLoadingMore,
    favoritesPageFailure,
    removingFavoriteId,
    fetchFavorites,
    applyInitialFavorites,
    clearFavorites,
    removeFavorite,
    loadMoreFavorites,
  };
}
