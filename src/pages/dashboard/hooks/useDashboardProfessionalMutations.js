import { ptBR } from '../../../feedback/messages/ptBR';
import { FIELD_LIMITS, exceedsFieldLimit } from '../../../shared/lib/fieldLimits';
import { useState } from 'react';
import { getWorkingDaysFromAvailability } from '../../../entities/professional/availability';
import { isAcceptedProfessional } from '../../../entities/professional/professionalStatus';
import { timeToMinutes, toUpperClean } from '../rules/formValues';
import {
  approvePartnerProfessional,
  deletePartnerProfessional,
  fetchUserName,
  insertProfessional,
  updateProfessionalWithAvailability,
  updateProfessionalStatus,
} from '../api/dashboardProfessionalsApi';
import { getRequestErrorKey } from '../../../shared/lib/errors/requestError';

export function useDashboardProfessionalMutations({
  userId,
  business,
  partnerProfessional,
  getActionScope,
  refreshSavedAction,
  catalogLabel,
  refreshOverview,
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
}) {
  const [submittingProfessional, setSubmittingProfessional] = useState(false);
  const [submittingAdminProf, setSubmittingAdminProf] = useState(false);

  const { professionals: professionalsLabel } = ptBR.alerts.action_refresh_targets;
  const loadProfessionals = (isCurrent) => reloadProfessionals(business.id, business.owner_id, isCurrent);
  const refreshTeam = (successKey, isCurrent) => {
    let outstanding = [
      async () => {
        const professionals = await loadProfessionals(isCurrent);
        return Array.isArray(professionals) ? true : professionals;
      },
      () => refreshOverview ? refreshOverview({ isActive: isCurrent }) : true,
    ];
    return refreshSavedAction({
      successKey,
      label: `${professionalsLabel}, ${ptBR.alerts.action_refresh_targets.overview}`,
      refresh: async () => {
        const results = await Promise.allSettled(outstanding.map((load) => load()));
        outstanding = outstanding.filter((_, index) => results[index].status !== 'fulfilled' || results[index].value !== true);
        return outstanding.length === 0;
      },
      isCurrent,
    });
  };

  const registerOwnerAsProfessional = async () => {
    if (!business?.id || !userId || submittingAdminProf) return;
    const isCurrent = getActionScope();
    try {
      setSubmittingAdminProf(true);
      try {
        const userData = await fetchUserName(userId);
        if (!isCurrent()) return;
        const name = String(userData?.name || '').trim() || 'PROFISSIONAL';
        await insertProfessional({
          business_id: business.id,
          user_id: userId,
          name,
          status: 'active',
        });
      } catch (err) {
        if (!isCurrent()) return;
        const billingKey = getBillingErrorKey(err);
        if (billingKey) await uiAlert(billingKey, 'warning');
        else await uiAlert('dashboard.professional_update_error', 'error');
        return;
      }
      await refreshTeam('dashboard.professional_updated', isCurrent);
    } finally {
      setSubmittingAdminProf(false);
    }
  };

  const toggleStatusProfessional = async (p) => {
    const lockKey = `professional-status:${p?.id || 'item'}`;
    if (!lockAction(lockKey)) return;
    const isCurrent = getActionScope();
    if (!await checkProfessionalAccess(p.id) || !isCurrent()) {
      unlockAction(lockKey);
      return;
    }
    try {
      const newStatus = p.status === 'active' ? 'inactive' : 'active';
      try {
        if (newStatus === 'inactive') {
          const confirmed = await uiConfirm('dashboard.professional_inactivate_confirm', 'warning');
          if (!confirmed || !isCurrent()) return;
        }
        await updateProfessionalStatus(
          p.id,
          business.id,
          newStatus
        );
      } catch (error) {
        if (!isCurrent()) return;
        const msg = String(error?.message || '');
        const billingKey = getBillingErrorKey(error);
        if (billingKey) {
          await uiAlert(billingKey, 'warning');
        } else if (msg.includes('professional_future_bookings_blocked')) {
          await uiAlert('dashboard.professional_future_bookings_blocked', 'warning');
        } else {
          await uiAlert('dashboard.professional_toggle_error', 'error');
        }
        return;
      }
      await refreshTeam(
        newStatus === 'active' ? 'dashboard.professional_activated' : 'dashboard.professional_inactivated',
        isCurrent,
      );
    } finally {
      unlockAction(lockKey);
    }
  };

  const deleteProfessional = async (p) => {
    const lockKey = `professional-delete:${p?.id || 'item'}`;
    if (!lockAction(lockKey)) return;
    const isCurrent = getActionScope();
    if (!await checkProfessionalAccess(p.id) || !isCurrent()) {
      unlockAction(lockKey);
      return;
    }
    const isSelfProfessional = Boolean(p?.user_id && p.user_id === userId && business?.owner_id === userId);
    const ok = await uiConfirm(
      isSelfProfessional ? 'dashboard.professional_self_delete_confirm' : 'dashboard.professional_delete_confirm',
      'warning'
    );
    if (!ok || !isCurrent()) {
      unlockAction(lockKey);
      return;
    }
    try {
      try {
        await deletePartnerProfessional(p.id);
      } catch (error) {
        if (!isCurrent()) return;
        const requestKey = getRequestErrorKey(error);
        const msg = String(error?.message || '');
        if (msg.includes('professional_future_bookings_blocked')) await uiAlert('dashboard.professional_future_bookings_blocked', 'warning');
        else if (requestKey) await uiAlert(requestKey, 'warning');
        else await uiAlert('dashboard.professional_delete_error', 'error');
        return;
      }
      let professionalIds;
      let catalogReady = false;
      await refreshSavedAction({
        successKey: isSelfProfessional ? 'dashboard.professional_self_deleted' : 'dashboard.professional_deleted',
        label: () => catalogReady ? ptBR.alerts.action_refresh_targets.overview : professionalIds ? catalogLabel : professionalsLabel,
        isCurrent,
        refresh: async () => {
          if (!professionalIds) {
            const professionals = await loadProfessionals(isCurrent);
            if (!isCurrent()) return null;
            if (!Array.isArray(professionals)) return professionals;
            professionalIds = professionals.filter(isAcceptedProfessional).map(({ id }) => id);
          }
          if (!catalogReady) {
            const result = await reloadServices(business.id, professionalIds, isCurrent);
            if (result !== true) return result;
            catalogReady = true;
          }
          return refreshOverview ? refreshOverview({ isActive: isCurrent }) : true;
        },
      });
    } finally {
      unlockAction(lockKey);
    }
  };

  const updateProfessional = async (e) => {
    e.preventDefault();
    if (submittingProfessional) return;
    const isCurrent = getActionScope();
    try {
      setSubmittingProfessional(true);
      try {
        if (!await checkProfessionalAccess(editingProfessionalId) || !isCurrent()) return;
        const availability = Array.isArray(formProfessional.availability) ? formProfessional.availability : [];
        const activeDays = getWorkingDaysFromAvailability(availability);
        if (!activeDays.length) throw new Error('professional_availability_no_active_days');
        for (const h of availability) {
          if (h.is_active === false) continue;
          const start = timeToMinutes(h.start_time);
          const end = timeToMinutes(h.end_time);
          const breakStart = h.break_start_time ? timeToMinutes(h.break_start_time) : null;
          const breakEnd = h.break_end_time ? timeToMinutes(h.break_end_time) : null;
          if (!Number.isFinite(start) || !Number.isFinite(end)) throw new Error('invalid_professional_availability');
          if (start >= end) throw new Error('professional_closing_time_invalid');
          if ((breakStart == null) !== (breakEnd == null)) throw new Error('invalid_professional_availability');
          if (breakStart != null && (breakStart >= breakEnd || breakStart < start || breakEnd > end)) throw new Error('invalid_professional_availability');
        }
        const payload = {
          name: String(formProfessional.name || '').trim(),
          occupation: toUpperClean(formProfessional.occupation) || null,
          years_experience: formProfessional.years_experience !== '' ? Number(formProfessional.years_experience) : null,
          availability: availability.map((h) => ({
            day_of_week: Number(h.day_of_week),
            is_active: h.is_active !== false,
            start_time: h.start_time || '08:00',
            end_time: h.end_time || '18:00',
            break_start_time: h.break_start_time || null,
            break_end_time: h.break_end_time || null,
          })),
        };
        if (!payload.name) throw new Error('name_required');
        if (exceedsFieldLimit(payload.name, FIELD_LIMITS.professionals_name)) {
          await uiAlert('alerts.text_too_long', 'warning', { field: ptBR.fieldLabels.name, limit: FIELD_LIMITS.professionals_name });
          return;
        }
        if (exceedsFieldLimit(payload.occupation, FIELD_LIMITS.professionals_occupation)) {
          await uiAlert('alerts.text_too_long', 'warning', {
            field: ptBR.dashboard.professional_activity_label,
            limit: FIELD_LIMITS.professionals_occupation,
          });
          return;
        }
        await updateProfessionalWithAvailability(editingProfessionalId, payload);
      } catch (e) {
        if (!isCurrent()) return;
        const msg = String(e?.message || '');
        if (msg === 'professional_closing_time_invalid') await uiAlert('dashboard.professional_closing_time_invalid', 'warning');
        else if (msg.includes('professional_break_blocked')) await uiAlert('dashboard.professional_break_blocked', 'error');
        else if (msg.includes('professional_day_blocked')) await uiAlert('dashboard.professional_day_blocked', 'error');
        else if (msg.includes('professional_schedule_blocked')) await uiAlert('dashboard.professional_schedule_blocked', 'error');
        else await uiAlert('dashboard.professional_update_error', 'error');
        return;
      }
      if (!isCurrent()) return;
      setShowEditProfessional(false);
      setEditingProfessionalId(null);
      await refreshTeam('dashboard.professional_updated', isCurrent);
    } finally {
      setSubmittingProfessional(false);
    }
  };

  const approvePartner = async (prof) => {
    const lockKey = `partner-approve:${prof?.id || 'item'}`;
    if (!lockAction(lockKey)) return;
    if (partnerProfessional) {
      await uiAlert('dashboard.partner_access_restricted', 'warning');
      unlockAction(lockKey);
      return;
    }
    const isCurrent = getActionScope();
    try {
      try {
        await approvePartnerProfessional(prof.id, business.id);
      } catch (err) {
        if (!isCurrent()) return;
        const billingKey = getBillingErrorKey(err);
        const requestKey = getRequestErrorKey(err);
        if (billingKey) await uiAlert(billingKey, 'warning');
        else if (requestKey) await uiAlert(requestKey, 'warning');
        else await uiAlert('dashboard.partner_approve_error', 'error');
        return;
      }
      await refreshTeam('dashboard.professional_approved', isCurrent);
    } finally {
      unlockAction(lockKey);
    }
  };

  return {
    submittingProfessional,
    submittingAdminProf,
    registerOwnerAsProfessional,
    toggleStatusProfessional,
    deleteProfessional,
    updateProfessional,
    approvePartner,
  };
}
