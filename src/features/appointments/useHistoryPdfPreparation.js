import { useCallback, useEffect, useRef, useState } from 'react';
import { useFeedback } from '../../feedback/useFeedback';
import { deferPreloadReload, isRecoverableLazyLoadError, reloadCurrentPage, subscribePreloadRecovery } from '../../shared/lib/preloadRecovery';
import { loadHistoryPdfRenderer } from './appointmentPdf';

const recoveryNoticeMs = 1500;

export function useHistoryPdfPreparation(section) {
  const feedback = useFeedback();
  const [renderer, setRenderer] = useState(null);
  const [failed, setFailed] = useState(false);
  const alertShown = useRef(false);

  const showRecoveryNotice = useCallback(() => {
    if (!deferPreloadReload(recoveryNoticeMs)) return false;
    setFailed(true);
    if (!alertShown.current) {
      alertShown.current = true;
      feedback.showMessage('alerts.pdf_reloading');
    }
    return true;
  }, [feedback]);

  const reportFailure = useCallback((context, error) => {
    setFailed(true);
    if (showRecoveryNotice() || alertShown.current) return;
    alertShown.current = true;

    if (isRecoverableLazyLoadError(error)) {
      console.warn(context, error);
      void feedback.confirm('alerts.pdf_reload_required').then((confirmed) => {
        if (confirmed) reloadCurrentPage();
      });
    } else {
      console.error(context, error);
      feedback.showMessage('alerts.pdf_prepare_error', { section });
    }
  }, [feedback, section, showRecoveryNotice]);

  useEffect(() => {
    let active = true;
    const unsubscribe = subscribePreloadRecovery(showRecoveryNotice);
    loadHistoryPdfRenderer().then((value) => {
      if (active) setRenderer(value);
    }).catch((error) => {
      if (active) reportFailure('Falha ao preparar o PDF.', error);
    }).finally(unsubscribe);
    return () => { active = false; unsubscribe(); };
  }, [reportFailure, showRecoveryNotice]);

  return { renderer, failed, reportFailure };
}
