import { useCallback, useEffect, useId } from 'react';
import { discardFeedbackByPresentation } from './feedbackStore';
import { ptBR } from './messages/ptBR.js';
import { useFeedback } from './useFeedback';

export function useReviewPublicationConsent(scope) {
  const presentation = useId();
  const { confirmCustom } = useFeedback();

  useEffect(() => () => discardFeedbackByPresentation(presentation), [presentation, scope]);

  return useCallback(() => confirmCustom({
    ...ptBR.alerts.review_publish_confirm,
    presentation,
  }), [confirmCustom, presentation]);
}
