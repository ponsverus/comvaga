import { useState } from 'react';
import { toNumberOrNull, toUpperClean } from '../utils';
import {
  activateService,
  deleteServiceSafely,
  deactivateService,
  insertService,
  updateServiceById,
} from '../api/dashboardApi';
import { getRequestErrorKey } from '../../../utils/requestError';

export function useDashboardServiceMutations({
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
}) {
  const [submittingService, setSubmittingService] = useState(false);

  const isServiceDuplicateNameError = (error) => {
    const raw = `${error?.code || ''} ${error?.message || ''} ${error?.details || ''}`.toLowerCase();
    return raw.includes('23505')
      || raw.includes('ux_services_active_professional_normalized_name')
      || raw.includes('duplicate key');
  };

  const resetServiceForm = () => {
    setShowNewService(false);
    setEditingServiceId(null);
    setFormService({ name: '', duration_minutes: '', price: '', offer_price: '', professional_id: '' });
  };

  const createService = async (e) => {
    e.preventDefault();
    if (submittingService || !businessGroup) return;
    try {
      setSubmittingService(true);
      if (!business?.id) throw new Error('Erro ao carregar o negocio');
      const profId = formService.professional_id;
      if (!await checkProfessionalAccess(profId)) return;
      const price = toNumberOrNull(formService.price);
      const offerPrice = toNumberOrNull(formService.offer_price);
      if (price == null) {
        await uiAlert('dashboard.service_price_invalid', 'error');
        return;
      }
      if (offerPrice != null && offerPrice >= price) throw new Error('Valor da oferta deve ser menor.');
      const payload = {
        name: toUpperClean(formService.name),
        professional_id: profId,
        duration_minutes: toNumberOrNull(formService.duration_minutes),
        price: price,
        offer_price: offerPrice,
        is_active: true,
        business_id: business.id,
      };
      if (!payload.name) throw new Error('Nome da entrega e obrigatorio.');
      if (!payload.professional_id) throw new Error('Selecione um profissional.');
      if (!payload.duration_minutes) throw new Error('Tempo inválido.');
      await insertService(payload);
      await uiAlert(`dashboard.business.${businessGroup}.service_created`, 'success');
      resetServiceForm();
      await reloadServices(business.id, [profId]);
    } catch (e2) {
      const billingKey = getBillingErrorKey(e2);
      const msg = String(e2?.message || '');
      if (billingKey) await uiAlert(billingKey, 'warning');
      else if (isServiceDuplicateNameError(e2)) await uiAlert(`dashboard.business.${businessGroup}.service_duplicate_name`, 'warning');
      else if (msg.includes('oferta')) await uiAlert('dashboard.service_offer_price_invalid', 'error');
      else if (msg.includes('Tempo')) await uiAlert('dashboard.service_duration_invalid', 'error');
      else if (msg.includes('Selecione')) await uiAlert(`dashboard.business.${businessGroup}.service_professional_required`, 'error');
      else await uiAlert(`dashboard.business.${businessGroup}.service_create_error`, 'error');
    } finally {
      setSubmittingService(false);
    }
  };

  const updateService = async (e) => {
    e.preventDefault();
    if (submittingService || !businessGroup) return;
    try {
      setSubmittingService(true);
      const profId = formService.professional_id;
      if (!await checkProfessionalAccess(profId)) return;
      const price = toNumberOrNull(formService.price);
      const offerPrice = toNumberOrNull(formService.offer_price);
      if (!toUpperClean(formService.name)) throw new Error('Nome da entrega e obrigatorio.');
      if (!profId) throw new Error('Selecione um profissional.');
      if (!toNumberOrNull(formService.duration_minutes)) throw new Error('Tempo inválido.');
      if (price == null) {
        await uiAlert('dashboard.service_price_invalid', 'error');
        return;
      }
      if (offerPrice != null && offerPrice >= price) throw new Error('Valor da oferta deve ser menor.');
      const payload = {
        name: toUpperClean(formService.name),
        duration_minutes: toNumberOrNull(formService.duration_minutes),
        price: price,
        offer_price: offerPrice,
        professional_id: profId,
      };
      const currentService = (services || []).find((item) => item.id === editingServiceId);
      const professionalChanged = currentService?.professional_id && currentService.professional_id !== profId;

      if (professionalChanged) {
        await insertService({ ...payload, is_active: true, business_id: business.id });
        await uiAlert(`dashboard.business.${businessGroup}.service_created`, 'success');
      } else {
        await updateServiceById(editingServiceId, business.id, payload);
        await uiAlert(`dashboard.business.${businessGroup}.service_updated`, 'success');
      }
      resetServiceForm();
      await reloadServices(
        business.id,
        professionalChanged ? [currentService.professional_id, profId].filter(Boolean) : [profId]
      );
    } catch (e2) {
      const billingKey = getBillingErrorKey(e2);
      const msg = String(e2?.message || '');
      if (billingKey) await uiAlert(billingKey, 'warning');
      else if (isServiceDuplicateNameError(e2)) await uiAlert(`dashboard.business.${businessGroup}.service_duplicate_name`, 'warning');
      else if (msg.includes('oferta')) await uiAlert('dashboard.service_offer_price_invalid', 'error');
      else if (msg.includes('Tempo')) await uiAlert('dashboard.service_duration_invalid', 'error');
      else if (msg.includes('Selecione')) await uiAlert(`dashboard.business.${businessGroup}.service_professional_required`, 'error');
      else await uiAlert(`dashboard.business.${businessGroup}.service_update_error`, 'error');
    } finally {
      setSubmittingService(false);
    }
  };

  const deleteService = async (service) => {
    if (!businessGroup) return;
    const lockKey = `entrega-delete:${service?.id || 'item'}`;
    if (!lockAction(lockKey)) return;
    if (!await checkProfessionalAccess(service.professional_id)) {
      unlockAction(lockKey);
      return;
    }
    const ok = await uiConfirm(`dashboard.business.${businessGroup}.service_delete_confirm`, 'warning');
    if (!ok) {
      unlockAction(lockKey);
      return;
    }
    try {
      await deleteServiceSafely(service.id);
      await uiAlert(`dashboard.business.${businessGroup}.service_deleted`, 'success');
      await reloadServices(business.id, [service.professional_id]);
    } catch (error) {
      const requestKey = getRequestErrorKey(error, {
        serviceFutureBookingsKey: `dashboard.business.${businessGroup}.service_future_bookings_blocked`,
      });
      if (requestKey) await uiAlert(requestKey, 'warning');
      else await uiAlert(`dashboard.business.${businessGroup}.service_delete_error`, 'error');
    } finally {
      unlockAction(lockKey);
    }
  };

  const toggleStatusService = async (service) => {
    if (!businessGroup) return;
    const lockKey = `entrega-status:${service?.id || 'item'}`;
    if (!lockAction(lockKey)) return;
    if (!await checkProfessionalAccess(service.professional_id)) {
      unlockAction(lockKey);
      return;
    }
    try {
      if (service.is_active) {
        await deactivateService(service.id);
        await uiAlert(`dashboard.business.${businessGroup}.service_deactivated`, 'success');
      } else {
        await activateService(service.id);
        await uiAlert(`dashboard.business.${businessGroup}.service_activated`, 'success');
      }
      await reloadServices(business.id, [service.professional_id]);
    } catch (error) {
      const requestKey = getRequestErrorKey(error, {
        serviceFutureBookingsKey: `dashboard.business.${businessGroup}.service_future_bookings_blocked`,
      });
      if (requestKey) await uiAlert(requestKey, 'warning');
      else await uiAlert(`dashboard.business.${businessGroup}.service_toggle_error`, 'error');
    } finally {
      unlockAction(lockKey);
    }
  };

  return {
    submittingService,
    createService,
    updateService,
    deleteService,
    toggleStatusService,
  };
}
