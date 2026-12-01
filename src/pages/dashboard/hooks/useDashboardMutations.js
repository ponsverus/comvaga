import { useRef } from 'react';
import {
  cancelProfessionalAppointment,
  completeAppointmentProfessional,
} from '../api/dashboardApi';
import { getRequestErrorKey } from '../../../utils/requestError';
import { useDashboardBusinessMutations } from './useDashboardBusinessMutations';
import { useDashboardServiceMutations } from './useDashboardServiceMutations';
import { useDashboardProfessionalMutations } from './useDashboardProfessionalMutations';

export function useDashboardMutations({
  userId,
  business,
  businessGroup,
  partnerProfessional,
  reloadBusiness,
  reloadProfessionals,
  reloadServices,
  reloadAppointments,
  reloadGallery,
  loadOverview,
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

  const lockAction = (key) => {
    if (actionLocksRef.current.has(key)) return false;
    actionLocksRef.current.add(key);
    return true;
  };

  const unlockAction = (key) => {
    actionLocksRef.current.delete(key);
  };

  const getBillingErrorKey = (error) => {
    const raw = `${error?.code || ''} ${error?.message || ''} ${error?.details || ''}`.toLowerCase();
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
    business,
    businessGroup,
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
    aprovarPartner,
  } = useDashboardProfessionalMutations({
    userId,
    business,
    partnerProfessional,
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

  const confirmAppointment = async (a) => {
    const lockKey = `agendamento-confirmar:${a?.id || 'item'}`;
    if (!lockAction(lockKey)) return;
    if (!await checkProfessionalAccess(a.professional_id)) {
      unlockAction(lockKey);
      return;
    }
    try {
      await completeAppointmentProfessional(a.id);
      await uiAlert('dashboard.booking_confirmed', 'success');
      await reloadAppointments();
      await loadOverview(business.id, undefined, undefined, undefined, partnerProfessional?.id ?? null, { silent: true });
    } catch (error) {
      const requestKey = getRequestErrorKey(error);
      if (requestKey) await uiAlert(requestKey, 'warning');
      else await uiAlert('dashboard.booking_confirm_error', 'error');
    } finally {
      unlockAction(lockKey);
    }
  };

  const cancelAppointment = async (a) => {
    const lockKey = `agendamento-cancelar:${a?.id || 'item'}`;
    if (!lockAction(lockKey)) return;
    if (!await checkProfessionalAccess(a.professional_id)) {
      unlockAction(lockKey);
      return;
    }
    const ok = await uiConfirm('dashboard.booking_cancel_confirm', 'warning');
    if (!ok) {
      unlockAction(lockKey);
      return;
    }
    try {
      await cancelProfessionalAppointment(a.id);
      await uiAlert('dashboard.booking_canceled', 'error');
      await reloadAppointments();
      await loadOverview(business.id, undefined, undefined, undefined, partnerProfessional?.id ?? null, { silent: true });
    } catch (error) {
      const requestKey = getRequestErrorKey(error);
      if (requestKey) await uiAlert(requestKey, 'warning');
      else await uiAlert('dashboard.booking_cancel_error', 'error');
    } finally {
      unlockAction(lockKey);
    }
  };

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
    aprovarPartner,
    confirmAppointment,
    cancelAppointment,
  };
}
