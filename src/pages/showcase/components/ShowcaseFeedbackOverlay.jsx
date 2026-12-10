import { retryFeedback } from '../../../feedback/feedbackStore';
import { ptBR } from '../../../feedback/messages/ptBR';
import { useFeedback, useFeedbackState } from '../../../feedback/useFeedback';
import { AlertModal, ConfirmModal } from './ShowcaseOverlays';

export default function ShowcaseFeedbackOverlay({ isLight }) {
  const state = useFeedbackState();
  const { close, next, previous } = useFeedback();
  const payload = state.open && state.payload?.presentation === 'showcase' ? state.payload : null;

  if (!payload) return null;

  const dismissAlert = () => {
    if (state.hasNext) next();
    else close(true);
  };

  const actions = ptBR.alerts.refresh_actions;
  const retrying = state.isRetrying;

  return (
    <div className={isLight ? 'showcase-light' : undefined}>
      {payload.type === 'confirm' ? (
        <ConfirmModal
          open
          onCancel={() => close(false)}
          onConfirm={() => close(true)}
          title={payload.title}
          body={payload.body}
          confirmText={payload.confirmText}
          cancelText={payload.cancelText}
          isLight={isLight}
        />
      ) : (
        <AlertModal
          open
          onClose={payload.retry ? () => close(false) : dismissAlert}
          title={payload.title}
          body={payload.body}
          buttonText={payload.buttonText}
          isLight={isLight}
          isPaged={state.isPaged}
          hasNext={state.hasNext}
          hasPrevious={state.hasPrevious}
          onNext={next}
          onPrevious={previous}
          onRetry={payload.retry ? () => retryFeedback(payload) : undefined}
          retryText={retrying ? actions.retrying : actions.retry}
          closeText={actions.close}
          retrying={retrying}
        />
      )}
    </div>
  );
}
