import { useCallback, useEffect, useId } from 'react';
import { discardFeedbackByPresentation } from '../../feedback/feedbackStore';
import { ptBR } from '../../feedback/messages/ptBR.js';
import { useFeedback } from '../../feedback/useFeedback';

export function useReviewPublicationConsent(scope) {
  const presentation = useId();
  const { confirmCustom } = useFeedback();

  useEffect(() => () => discardFeedbackByPresentation(presentation), [presentation, scope]);

  return useCallback(() => confirmCustom({
    ...ptBR.alerts.review_publish_confirm,
    presentation,
  }), [confirmCustom, presentation]);
}
