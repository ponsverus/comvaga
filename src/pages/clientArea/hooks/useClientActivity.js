import { useCallback, useEffect, useRef } from 'react';
import { useSectionLoads } from '../../../shared/hooks/useSectionLoads';
import { useClientAppointments } from './useClientAppointments';
import { useClientFavorites } from './useClientFavorites';
import { useClientReviews } from './useClientReviews';

export function useClientActivity({ clientId, uiAlert, uiConfirm, feedback, navigate }) {
  const { sections, loadSection, resetSections } = useSectionLoads();
  const clientIdRef = useRef(clientId);
  useEffect(() => {
    clientIdRef.current = clientId;
    return () => { clientIdRef.current = null; };
  }, [clientId]);

  const { checkAppointmentReviews, clearReviews, ...reviews } = useClientReviews({ clientId, feedback, loadSection });
  const { clearAppointments, ...appointments } = useClientAppointments({
    clientId,
    clientIdRef,
    appointmentsReady: sections.appointments?.status === 'ready',
    checkAppointmentReviews,
    uiAlert,
    uiConfirm,
    feedback,
    navigate,
  });
  const { clearFavorites, ...favorites } = useClientFavorites({ clientId, clientIdRef, uiAlert });

  const clearActivity = useCallback(() => {
    clearFavorites();
    clearReviews();
    resetSections();
    clearAppointments();
  }, [clearAppointments, clearFavorites, clearReviews, resetSections]);

  return {
    ...appointments,
    ...favorites,
    ...reviews,
    sections,
    loadSection,
    clearActivity,
  };
}
