import { fetchCurrentClientId } from '../../../entities/client/clientsApi';
import { useCallback, useRef, useState } from 'react';
import { useReviewPublicationConsent } from '../../../features/reviews/useReviewPublicationConsent';
import { setFavorite } from '../../../features/favorites/favorites';
import {
  createBusinessReview,
  fetchBusinessFavorite,
} from '../api/showcaseApi';

export function useShowcaseInteractions({
  user,
  userType,
  businessId,
  reviewRating,
  reviewText,
}) {
  const [isFavorite, setIsFavorite] = useState(false);
  const [favoriteLoading, setFavoriteLoading] = useState(false);
  const [reviewLoading, setReviewLoading] = useState(false);
  const [clientId, setClientId] = useState(null);
  const favoriteLockRef = useRef(false);
  const reviewSubmitLock = useRef(false);

  const clientUserId = userType === 'client' ? user?.id ?? null : null;
  const confirmReviewPublication = useReviewPublicationConsent(JSON.stringify([clientUserId, businessId]));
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
      if (!await ensureClientId()) return false;
      const nextFavorite = !isFavorite;
      await setFavorite({ type: 'business', targetId: businessId, favorite: nextFavorite });
      setIsFavorite(nextFavorite);
      return nextFavorite;
    } finally {
      favoriteLockRef.current = false;
      setFavoriteLoading(false);
    }
  }, [ensureClientId, isFavorite, businessId, user, userType]);

  const submitReview = useCallback(async () => {
    if (!user || userType !== 'client' || !businessId || reviewSubmitLock.current) return false;
    reviewSubmitLock.current = true;
    try {
      const consent = await confirmReviewPublication();
      if (!consent) return false;
      setReviewLoading(true);
      const currentClientId = await ensureClientId();
      if (!currentClientId) return false;
      await createBusinessReview({
        businessId,
        rating: reviewRating,
        comment: reviewText || null,
        consent,
      });
      return true;
    } finally {
      reviewSubmitLock.current = false;
      setReviewLoading(false);
    }
  }, [
    confirmReviewPublication,
    reviewRating,
    reviewText,
    businessId,
    ensureClientId,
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
