import { useState } from 'react';
import { getFeedbackState } from '../../../feedback/feedbackStore';
import { ptBR } from '../../../feedback/messages/ptBR';
import { useFeedback, useFeedbackState } from '../../../feedback/useFeedback';
import { AlertModal, ConfirmModal } from './ShowcaseOverlays';

export default function ShowcaseFeedbackOverlay({ isLight }) {
  const state = useFeedbackState();
  const [pendingRetry, setPendingRetry] = useState(null);
  const { close, next, previous } = useFeedback();
  const payload = state.open && state.payload?.presentation === 'showcase' ? state.payload : null;

  if (!payload) return null;

  const dismissAlert = () => {
    if (state.hasNext) next();
    else close(true);
  };

  const retrying = pendingRetry === payload;
  const retry = async () => {
    if (retrying) return;
    setPendingRetry(payload);
    try {
      const loaded = await payload.onRetry();
      if (loaded && getFeedbackState().payload === payload) close(true);
    } finally {
      setPendingRetry((current) => current === payload ? null : current);
    }
  };

  return (
    <div className={isLight ? 'showcase-light' : undefined}>
      {payload.type === 'confirm' ? (
        <ConfirmModal
          open
          onCancel={() => close(false)}
          onConfirm={payload.onRetry ? retry : () => close(true)}
          confirmDisabled={retrying}
          title={payload.title}
          body={payload.body}
          confirmText={retrying ? ptBR.showcase.section_load_actions.retrying : payload.confirmText}
          cancelText={payload.cancelText}
          isLight={isLight}
        />
      ) : (
        <AlertModal
          open
          onClose={dismissAlert}
          title={payload.title}
          body={payload.body}
          buttonText={payload.buttonText}
          isLight={isLight}
          isPaged={state.isPaged}
          hasNext={state.hasNext}
          hasPrevious={state.hasPrevious}
          onNext={next}
          onPrevious={previous}
          onRetry={payload.onRetry ? retry : undefined}
          retryText={retrying ? ptBR.showcase.section_load_actions.retrying : payload.confirmText}
          closeText={payload.cancelText}
          retrying={retrying}
        />
      )}
    </div>
  );
}
