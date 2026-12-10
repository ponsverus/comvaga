import { FIELD_LIMITS, exceedsFieldLimit } from '../../../utils/fieldLimits';
import { useState } from 'react';
import { EMPTY_SERVICE_FORM, toNumberOrNull, toUpperClean } from '../utils';
import {
  activateService,
  deleteServiceSafely,
  deactivateService,
  insertService,
  updateServiceById,
} from '../api/dashboardApi';
import { getRequestErrorKey } from '../../../utils/requestError';

const MAX_SERVICE_DURATION_MINUTES = 600;

function validateServiceValues(formService) {
  const name = toUpperClean(formService.name);
  if (!name) return { errorKey: 'dashboard.service_name_required' };
  if (exceedsFieldLimit(name, FIELD_LIMITS.services_name)) {
    return { errorKey: 'alerts.text_too_long', params: { field: 'Nome', limit: FIELD_LIMITS.services_name } };
  }

  const durationMinutes = Number(formService.duration_minutes);
  if (!Number.isInteger(durationMinutes) || durationMinutes < 1 || durationMinutes > MAX_SERVICE_DURATION_MINUTES) {
    return { errorKey: 'dashboard.service_duration_invalid' };
  }

  const priceInput = String(formService.price ?? '').trim();
  const price = toNumberOrNull(priceInput);
  if (price == null || Number(priceInput) < 0) {
    return { errorKey: 'dashboard.service_price_invalid' };
  }

  const offerInput = String(formService.offer_price ?? '').trim();
  const offerPrice = toNumberOrNull(offerInput);
  if (offerInput && (offerPrice == null || offerPrice <= 0 || offerPrice >= price)) {
    return { errorKey: 'dashboard.service_offer_price_invalid' };
  }

  return { values: { name, duration_minutes: durationMinutes, price, offer_price: offerPrice } };
}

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
    setFormService(EMPTY_SERVICE_FORM);
  };

  const createService = async (e) => {
    e.preventDefault();
    if (submittingService || !businessGroup) return;
    try {
      setSubmittingService(true);
      if (!business?.id) throw new Error('Erro ao carregar o negocio');
      const profId = formService.professional_id;
      if (!await checkProfessionalAccess(profId)) return;
      if (!profId) {
        await uiAlert(`dashboard.business.${businessGroup}.service_professional_required`, 'error');
        return;
      }
      const { values, errorKey, params } = validateServiceValues(formService);
      if (errorKey) {
        if (params) await uiAlert(errorKey, 'warning', params);
        else await uiAlert(errorKey, 'error');
        return;
      }
      const payload = {
        professional_id: profId,
        ...values,
        is_active: true,
        business_id: business.id,
      };
      await insertService(payload);
      await uiAlert(`dashboard.business.${businessGroup}.service_created`, 'success');
      resetServiceForm();
      await reloadServices(business.id, [profId]);
    } catch (e2) {
      const billingKey = getBillingErrorKey(e2);
      if (billingKey) await uiAlert(billingKey, 'warning');
      else if (isServiceDuplicateNameError(e2)) await uiAlert(`dashboard.business.${businessGroup}.service_duplicate_name`, 'warning');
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
      if (!profId) {
        await uiAlert(`dashboard.business.${businessGroup}.service_professional_required`, 'error');
        return;
      }
      const { values, errorKey, params } = validateServiceValues(formService);
      if (errorKey) {
        if (params) await uiAlert(errorKey, 'warning', params);
        else await uiAlert(errorKey, 'error');
        return;
      }
      const payload = {
        professional_id: profId,
        ...values,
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
      if (billingKey) await uiAlert(billingKey, 'warning');
      else if (isServiceDuplicateNameError(e2)) await uiAlert(`dashboard.business.${businessGroup}.service_duplicate_name`, 'warning');
      else await uiAlert(`dashboard.business.${businessGroup}.service_update_error`, 'error');
    } finally {
      setSubmittingService(false);
    }
  };

  const deleteService = async (service) => {
    if (!businessGroup) return;
    const lockKey = `service-delete:${service?.id || 'item'}`;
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
    const lockKey = `service-status:${service?.id || 'item'}`;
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
