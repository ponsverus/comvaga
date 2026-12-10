import { useEffect, useState } from 'react';

import FullScreenMessage from './ui/FullScreenMessageView';
import { getFeedbackState, retryFeedback, subscribeFeedback } from './feedbackStore';
import { useFeedback } from './useFeedback';

export default function FeedbackProvider({ children }) {
  const [st, setSt] = useState(() => getFeedbackState());
  const { close, next, previous } = useFeedback();

  useEffect(() => {
    return subscribeFeedback(setSt);
  }, []);

  return (
    <>
      {children}
      <FullScreenMessage
        open={st.open && st.payload?.presentation !== 'showcase'}
        payload={st.payload}
        hasNext={st.hasNext}
        hasPrevious={st.hasPrevious}
        isPaged={st.isPaged}
        retrying={st.isRetrying}
        onRetry={st.payload?.retry ? () => retryFeedback(st.payload) : undefined}
        onClose={close}
        onNext={next}
        onPrevious={previous}
      />
    </>
  );
}
