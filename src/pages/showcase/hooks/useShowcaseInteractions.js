import { useCallback, useRef, useState } from 'react';
import {
  addBusinessFavorite,
  createBusinessReview,
  fetchCurrentClientId,
  fetchBusinessFavorite,
  removeBusinessFavorite,
} from '../api/showcaseApi';

export function useShowcaseInteractions({
  user,
  userType,
  businessId,
  reviewRating,
  reviewText,
  refreshReviews,
}) {
  const [isFavorite, setIsFavorite] = useState(false);
  const [favoriteLoading, setFavoriteLoading] = useState(false);
  const [reviewLoading, setReviewLoading] = useState(false);
  const [clientId, setClientId] = useState(null);
  const favoriteLockRef = useRef(false);

  const clientUserId = userType === 'client' ? user?.id ?? null : null;
  const [previousClientUserId, setPreviousClientUserId] = useState(clientUserId);
  if (previousClientUserId !== clientUserId || (!businessId && (isFavorite || clientId !== null))) {
    setPreviousClientUserId(clientUserId);
    setIsFavorite(false);
    setClientId(null);
  }

  const ensureClientId = useCallback(async () => {
    if (!user || userType !== 'client') return null;
    if (clientId) return clientId;
    const currentClientId = await fetchCurrentClientId();
    setClientId(currentClientId);
    return currentClientId;
  }, [clientId, user, userType]);

  const checkFavorite = useCallback(async () => {
    if (!user || userType !== 'client' || !businessId) {
      setIsFavorite(false);
      return false;
    }
    try {
      const currentClientId = await ensureClientId();
      if (!currentClientId) return false;
      const favorite = await fetchBusinessFavorite({ clientId: currentClientId, businessId: businessId });
      setIsFavorite(favorite);
      return favorite;
    } catch {
      setIsFavorite(false);
      return false;
    }
  }, [ensureClientId, businessId, user, userType]);

  const toggleFavorite = useCallback(async () => {
    if (favoriteLockRef.current) return isFavorite;
    if (!user || userType !== 'client' || !businessId) return false;
    favoriteLockRef.current = true;
    setFavoriteLoading(true);
    try {
      const currentClientId = await ensureClientId();
      if (!currentClientId) return false;
      if (isFavorite) {
        await removeBusinessFavorite({ clientId: currentClientId, businessId: businessId });
        setIsFavorite(false);
        return false;
      }
      await addBusinessFavorite({ clientId: currentClientId, businessId: businessId });
      setIsFavorite(true);
      return true;
    } finally {
      favoriteLockRef.current = false;
      setFavoriteLoading(false);
    }
  }, [ensureClientId, isFavorite, businessId, user, userType]);

  const submitReview = useCallback(async () => {
    if (!user || userType !== 'client' || !businessId) return false;
    const currentClientId = await ensureClientId();
    if (!currentClientId) return false;
    setReviewLoading(true);
    try {
      await createBusinessReview({
        businessId: businessId,
        rating: reviewRating,
        comment: reviewText || null,
      });
      await refreshReviews(businessId);
      return true;
    } finally {
      setReviewLoading(false);
    }
  }, [
    reviewRating,
    reviewText,
    businessId,
    ensureClientId,
    refreshReviews,
    user,
    userType,
  ]);

  return {
    isFavorite,
    favoriteLoading,
    reviewLoading,
    checkFavorite,
    toggleFavorite,
    submitReview,
  };
}
