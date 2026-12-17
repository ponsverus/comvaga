import FullScreenMessage from './ui/FullScreenMessageView';
import { retryFeedback } from './feedbackStore';
import { useFeedback, useFeedbackState } from './useFeedback';

export default function FeedbackProvider({ children }) {
  const st = useFeedbackState();
  const { close, next, previous } = useFeedback();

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
