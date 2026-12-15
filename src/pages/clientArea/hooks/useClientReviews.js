import { useCallback, useEffect, useRef, useState } from 'react';
import { useReviewPublicationConsent } from '../../../features/reviews/useReviewPublicationConsent';
import { isRateLimitError } from '../../../shared/lib/errors/errorUtils';
import { getRequestErrorKey } from '../../../shared/lib/errors/requestError';
import { createBookingReview, fetchReviewedBookings } from '../api/clientAreaApi';

export function useClientReviews({ clientId, feedback, loadSection }) {
  const reviewScope = useRef({});
  const completedRows = useRef([]);
  const reviewCheckFailed = useRef(false);
  useEffect(() => () => { reviewScope.current = null; }, []);
  const [reviewsByAppointment, setReviewsByAppointment] = useState({});
  const [reviewLoading, setReviewLoading] = useState(false);
  const [reviewTarget, setReviewTarget] = useState(null);
  const [reviewRating, setReviewRating] = useState(0);
  const [reviewText, setReviewText] = useState('');
  const reviewSubmitLock = useRef(false);
  const confirmReviewPublication = useReviewPublicationConsent(JSON.stringify([clientId, reviewTarget?.id]));

  const checkAppointmentReviews = useCallback((rows) => {
    completedRows.current = rows.filter(({ status, id }) => status === 'completed' && id);
    if (reviewCheckFailed.current) return;
    const scope = reviewScope.current;
    loadSection('reviews', {
      isActive: () => reviewScope.current === scope,
      load: async () => {
        const ids = completedRows.current.map(({ id }) => id);
        const reviews = ids.length ? await fetchReviewedBookings(ids) : [];
        return { ids, reviews };
      },
      apply: ({ ids, reviews }) => {
        reviewCheckFailed.current = false;
        const checked = Object.fromEntries(ids.map((id) => [id, false]));
        for (const review of reviews) {
          if (review.booking_id) checked[review.booking_id] = review.id || true;
        }
        setReviewsByAppointment((current) => {
          for (const id of ids) {
            if (current[id] && !checked[id]) checked[id] = current[id];
          }
          return { ...current, ...checked };
        });
      },
      handleError: () => {
        reviewCheckFailed.current = true;
        return false;
      },
    });
  }, [loadSection]);

  const clearReviews = useCallback(() => {
    reviewScope.current = {};
    completedRows.current = [];
    reviewCheckFailed.current = false;
    setReviewsByAppointment({});
    setReviewTarget(null);
  }, []);

  const openReview = (appointment) => {
    const alreadyOpen = reviewTarget?.id === appointment?.id;
    setReviewTarget(alreadyOpen ? null : appointment);
    setReviewRating(0);
    setReviewText('');
  };

  const submitAppointmentReview = async () => {
    if (!reviewTarget?.id || reviewSubmitLock.current) return;
    if (!Number.isInteger(reviewRating) || reviewRating < 1 || reviewRating > 5) return;
    reviewSubmitLock.current = true;
    try {
      const consent = await confirmReviewPublication();
      if (!consent) return;
      setReviewLoading(true);
      await createBookingReview({
        bookingId: reviewTarget.id,
        rating: reviewRating,
        comment: reviewText,
        consent,
      });
      setReviewsByAppointment((prev) => ({
        ...prev,
        [reviewTarget.id]: true,
      }));
      setReviewTarget(null);
      setReviewText('');
      setReviewRating(0);
      feedback.showMessage('showcase.review_sent');
    } catch (e) {
      const requestKey = getRequestErrorKey(e);
      if (requestKey === 'alerts.rate_limit_exceeded' || isRateLimitError(e)) {
        feedback.showMessage('clientArea.review_rate_limit', { variant: 'warning' });
        return;
      }
      if (requestKey === 'alerts.request_timeout') {
        feedback.showMessage('alerts.request_timeout', { variant: 'warning' });
        return;
      }
      console.error('Client review send error:', e);
      feedback.showMessage('clientArea.review_send_error');
    } finally {
      reviewSubmitLock.current = false;
      setReviewLoading(false);
    }
  };

  return {
    reviewsByAppointment,
    reviewLoading,
    reviewTarget,
    reviewRating,
    setReviewRating,
    reviewText,
    setReviewText,
    checkAppointmentReviews,
    clearReviews,
    openReview,
    submitAppointmentReview,
  };
}
