import { ptBR } from '../../../feedback/messages/ptBR.js';
import { FIELD_LIMITS, exceedsFieldLimit } from '../../../shared/lib/fieldLimits';
import { useState } from 'react';
import { EMPTY_SERVICE_FORM, toNumberOrNull, toUpperClean } from '../rules/formValues';
import { activateService, deleteServiceSafely, deactivateService, insertService, updateServiceById } from '../api/dashboardServicesApi';
import { getRequestErrorKey } from '../../../shared/lib/errors/requestError';
import { getDurationError } from '../../../entities/service/serviceDuration';

function validateServiceValues(formService) {
  const name = toUpperClean(formService.name);
  if (!name) return { errorKey: 'dashboard.service_name_required' };
  if (exceedsFieldLimit(name, FIELD_LIMITS.services_name)) {
    return { errorKey: 'alerts.text_too_long', params: { field: ptBR.fieldLabels.name, limit: FIELD_LIMITS.services_name } };
  }

  const durationMinutes = Number(formService.duration_minutes);
  if (getDurationError(durationMinutes)) {
    return { errorKey: 'dashboard.service_duration_invalid' };
  }

  const priceInput = String(formService.price ?? '').trim();
  const price = toNumberOrNull(priceInput);
  if (price == null || Number(priceInput) < 0 || Number(priceInput) > FIELD_LIMITS.services_price_max) {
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
  catalogLabel,
  getActionScope,
  refreshSavedAction,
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

  const refreshCatalog = (successKey, professionalIds, isCurrent) => refreshSavedAction({
    successKey: `dashboard.business.${businessGroup}.${successKey}`,
    label: catalogLabel,
    refresh: () => reloadServices(business.id, professionalIds, isCurrent),
    isCurrent,
  });

  const saveService = async (e, serviceId) => {
    e.preventDefault();
    if (submittingService || !businessGroup) return;
    const isCurrent = getActionScope();
    const profId = formService.professional_id;
    const currentService = serviceId ? (services || []).find((item) => item.id === serviceId) : null;
    const professionalChanged = currentService?.professional_id && currentService.professional_id !== profId;

    setSubmittingService(true);
    try {
      try {
        if (!business?.id) throw new Error('Erro ao carregar o negocio');
        if (!await checkProfessionalAccess(profId) || !isCurrent()) return;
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
        const payload = { professional_id: profId, ...values };
        if (!serviceId || professionalChanged) {
          await insertService({ ...payload, is_active: true, business_id: business.id });
        } else {
          await updateServiceById(serviceId, business.id, payload);
        }
      } catch (error) {
        if (!isCurrent()) return;
        const billingKey = getBillingErrorKey(error);
        if (billingKey) await uiAlert(billingKey, 'warning');
        else if (error?.code === '23514' && `${error?.message || ''} ${error?.details || ''}`.includes('services_price_check')) {
          await uiAlert('dashboard.service_price_invalid', 'error');
        }
        else if (error?.code === '23514' && `${error?.message || ''} ${error?.details || ''}`.includes('services_duration_minutes_check')) {
          await uiAlert('dashboard.service_duration_invalid', 'error');
        }
        else if (isServiceDuplicateNameError(error)) await uiAlert(`dashboard.business.${businessGroup}.service_duplicate_name`, 'warning');
        else {
          const key = serviceId ? 'service_update_error' : 'service_create_error';
          await uiAlert(`dashboard.business.${businessGroup}.${key}`, 'error');
        }
        return;
      }

      if (!isCurrent()) return;
      resetServiceForm();
      await refreshCatalog(
        !serviceId || professionalChanged ? 'service_created' : 'service_updated',
        professionalChanged ? [currentService.professional_id, profId] : [profId],
        isCurrent,
      );
    } finally {
      setSubmittingService(false);
    }
  };

  const createService = (e) => saveService(e, null);
  const updateService = (e) => {
    if (!editingServiceId) {
      e.preventDefault();
      return;
    }
    return saveService(e, editingServiceId);
  };

  const deleteService = async (service) => {
    if (!businessGroup) return;
    const lockKey = `service-delete:${service?.id || 'item'}`;
    if (!lockAction(lockKey)) return;
    const isCurrent = getActionScope();
    if (!await checkProfessionalAccess(service.professional_id) || !isCurrent()) {
      unlockAction(lockKey);
      return;
    }
    const ok = await uiConfirm(`dashboard.business.${businessGroup}.service_delete_confirm`, 'warning');
    if (!ok || !isCurrent()) {
      unlockAction(lockKey);
      return;
    }
    try {
      try {
        await deleteServiceSafely(service.id);
      } catch (error) {
        if (!isCurrent()) return;
        const requestKey = getRequestErrorKey(error, {
          serviceFutureBookingsKey: `dashboard.business.${businessGroup}.service_future_bookings_blocked`,
        });
        if (requestKey) await uiAlert(requestKey, 'warning');
        else await uiAlert(`dashboard.business.${businessGroup}.service_delete_error`, 'error');
        return;
      }
      await refreshCatalog('service_deleted', [service.professional_id], isCurrent);
    } finally {
      unlockAction(lockKey);
    }
  };

  const toggleStatusService = async (service) => {
    if (!businessGroup) return;
    const lockKey = `service-status:${service?.id || 'item'}`;
    if (!lockAction(lockKey)) return;
    const isCurrent = getActionScope();
    if (!await checkProfessionalAccess(service.professional_id) || !isCurrent()) {
      unlockAction(lockKey);
      return;
    }
    try {
      try {
        if (service.is_active) {
          await deactivateService(service.id);
        } else {
          await activateService(service.id);
        }
      } catch (error) {
        if (!isCurrent()) return;
        const requestKey = getRequestErrorKey(error, {
          serviceFutureBookingsKey: `dashboard.business.${businessGroup}.service_future_bookings_blocked`,
        });
        if (requestKey) await uiAlert(requestKey, 'warning');
        else await uiAlert(`dashboard.business.${businessGroup}.service_toggle_error`, 'error');
        return;
      }
      await refreshCatalog(
        service.is_active ? 'service_deactivated' : 'service_activated',
        [service.professional_id],
        isCurrent,
      );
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
