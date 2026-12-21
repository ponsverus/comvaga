import { useEffect, useRef } from 'react';
import { cancelProfessionalAppointment, completeAppointmentProfessional } from '../api/dashboardAppointmentsApi';
import { getRequestErrorKey } from '../../../shared/lib/errors/requestError';
import { ptBR } from '../../../feedback/messages/ptBR';
import { useDashboardBusinessMutations } from './useDashboardBusinessMutations';
import { useDashboardServiceMutations } from './useDashboardServiceMutations';
import { useDashboardProfessionalMutations } from './useDashboardProfessionalMutations';

const refreshTargets = ptBR.alerts.action_refresh_targets;
const formatRefreshTargets = new Intl.ListFormat('pt-BR');

export function useDashboardMutations({
  userId,
  business,
  businessGroup,
  partnerProfessional,
  reloadBusiness,
  reloadProfessionals,
  reloadServices,
  reloadAppointments,
  applyAppointmentStatus,
  reloadGallery,
  refreshOverview,
  refreshAfterAction,
  navigate,
  checkProfessionalAccess,
  uiAlert,
  uiConfirm,
  setBusiness,
  setGalleryItems,
  formInfo,
  setFormInfo,
  formService,
  setFormService,
  services,
  editingServiceId,
  setEditingServiceId,
  setShowNewService,
  formProfessional,
  editingProfessionalId,
  setEditingProfessionalId,
  setShowEditProfessional,
}) {
  const actionLocksRef = useRef(new Set());
  const mutationScopeRef = useRef(null);
  const businessId = business?.id;
  const catalogLabel = refreshTargets.catalog[businessGroup] || refreshTargets.catalog.services;
  useEffect(() => {
    mutationScopeRef.current = {};
    return () => { mutationScopeRef.current = null; };
  }, [businessId, userId, partnerProfessional?.id]);

  const lockAction = (key) => {
    if (actionLocksRef.current.has(key)) return false;
    actionLocksRef.current.add(key);
    return true;
  };

  const unlockAction = (key) => {
    actionLocksRef.current.delete(key);
  };

  const getActionScope = () => {
    const scope = mutationScopeRef.current;
    return () => scope !== null && mutationScopeRef.current === scope;
  };

  const refreshSavedAction = ({ successKey, successParams, label, refresh, isCurrent }) => (
    refreshAfterAction({
      successKey,
      successParams,
      errorKey: 'alerts.action_refresh_failed',
      refreshSuccessKey: 'alerts.action_refresh_succeeded',
      refreshFailureKey: 'alerts.action_refresh_retry_failed',
      params: () => ({ data: typeof label === 'function' ? label() : label }),
      refresh,
      isCurrent,
    })
  );

  const getBillingErrorKey = (error) => {
    const raw = `${error?.code || ''} ${error?.message || ''} ${error?.details || ''}`.toLowerCase();
    if (raw.includes('professional_capacity_review_required')) return 'dashboard.professional_capacity_review_required';
    if (raw.includes('future_plan_professional_limit_reached')) return 'dashboard.future_plan_professional_limit_reached';
    if (raw.includes('plan_professional_limit_reached')) return 'dashboard.plan_professional_limit_reached';
    if (raw.includes('partner_plan_unavailable')) return 'dashboard.partner_plan_unavailable';
    return null;
  };

  const {
    logoUploading,
    infoSaving,
    themeSaving,
    galleryUploading,
    deletingBusiness,
    uploadLogoBusiness,
    saveBusinessInfo,
    saveTheme,
    deleteBusiness,
    uploadGallery,
    deleteGalleryImage,
  } = useDashboardBusinessMutations({
    getActionScope,
    refreshSavedAction,
    userId,
    business,
    partnerProfessional,
    reloadBusiness,
    reloadGallery,
    navigate,
    uiAlert,
    uiConfirm,
    setBusiness,
    setGalleryItems,
    formInfo,
    setFormInfo,
    lockAction,
    unlockAction,
  });

  const {
    submittingService,
    createService,
    updateService,
    deleteService,
    toggleStatusService,
  } = useDashboardServiceMutations({
    getActionScope,
    refreshSavedAction,
    business,
    businessGroup,
    catalogLabel,
    reloadServices,
    checkProfessionalAccess,
    uiAlert,
    uiConfirm,
    formService,
    setFormService,
    services,
    editingServiceId,
    setEditingServiceId,
    setShowNewService,
    lockAction,
    unlockAction,
    getBillingErrorKey,
  });

  const {
    submittingProfessional,
    submittingAdminProf,
    registerOwnerAsProfessional,
    toggleStatusProfessional,
    deleteProfessional,
    updateProfessional,
    approvePartner,
  } = useDashboardProfessionalMutations({
    refreshOverview,
    getActionScope,
    refreshSavedAction,
    userId,
    business,
    partnerProfessional,
    catalogLabel,
    reloadProfessionals,
    reloadServices,
    checkProfessionalAccess,
    uiAlert,
    uiConfirm,
    formProfessional,
    editingProfessionalId,
    setEditingProfessionalId,
    setShowEditProfessional,
    lockAction,
    unlockAction,
    getBillingErrorKey,
  });

  const changeAppointment = async (appointment, { status, write, successKey, errorKey, confirmKey }) => {
    const lockKey = `appointment:${appointment.id}`;
    if (!lockAction(lockKey)) return;
    const isCurrent = getActionScope();
    try {
      if (!await checkProfessionalAccess(appointment.professional_id)) return;
      if (confirmKey && !await uiConfirm(confirmKey, 'warning')) return;
      if (!isCurrent()) return;
      try {
        await write(appointment.id);
      } catch (error) {
        if (!isCurrent()) return;
        const requestKey = getRequestErrorKey(error);
        await uiAlert(requestKey || errorKey, requestKey ? 'warning' : 'error');
        return;
      }
      if (!isCurrent()) return;
      const changedAt = performance.now();
      applyAppointmentStatus(appointment.id, status);
      let outstanding = [
        { label: refreshTargets.appointments, load: () => reloadAppointments({ changedAt, isActive: isCurrent }) },
        { label: refreshTargets.overview, load: () => refreshOverview({ isActive: isCurrent }) },
      ];
      await refreshSavedAction({
        successKey,
        label: () => formatRefreshTargets.format(outstanding.map(({ label }) => label)),
        isCurrent,
        refresh: async () => {
          const results = await Promise.allSettled(outstanding.map(({ load }) => load()));
          outstanding = outstanding.filter((_, index) => {
            const result = results[index];
            return result.status === 'rejected' || result.value !== true;
          });
          return outstanding.length === 0;
        },
      });
    } finally {
      unlockAction(lockKey);
    }
  };

  const confirmAppointment = (appointment) => changeAppointment(appointment, {
    status: 'completed',
    write: completeAppointmentProfessional,
    successKey: 'dashboard.booking_confirmed',
    errorKey: 'dashboard.booking_confirm_error',
  });

  const cancelAppointment = (appointment) => changeAppointment(appointment, {
    status: 'canceled_by_professional',
    write: cancelProfessionalAppointment,
    successKey: 'dashboard.booking_canceled',
    errorKey: 'dashboard.booking_cancel_error',
    confirmKey: 'dashboard.booking_cancel_confirm',
  });

  return {
    logoUploading,
    infoSaving,
    themeSaving,
    galleryUploading,
    submittingService,
    submittingProfessional,
    submittingAdminProf,
    deletingBusiness,
    registerOwnerAsProfessional,
    uploadLogoBusiness,
    saveBusinessInfo,
    saveTheme,
    deleteBusiness,
    uploadGallery,
    deleteGalleryImage,
    createService,
    updateService,
    deleteService,
    toggleStatusService,
    toggleStatusProfessional,
    deleteProfessional,
    updateProfessional,
    approvePartner,
    confirmAppointment,
    cancelAppointment,
  };
}
