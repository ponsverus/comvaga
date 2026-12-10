import { FIELD_LIMITS, exceedsFieldLimit } from '../../../utils/fieldLimits';
import { useState } from 'react';
import { getWorkingDaysFromAvailability, timeToMinutes, toUpperClean } from '../utils';
import {
  approvePartnerProfessional,
  deletePartnerProfessional,
  fetchUserName,
  insertProfessional,
  updateProfessionalWithAvailability,
  updateProfessionalStatus,
} from '../api/dashboardApi';
import { getRequestErrorKey } from '../../../utils/requestError';

export function useDashboardProfessionalMutations({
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
}) {
  const [submittingProfessional, setSubmittingProfessional] = useState(false);
  const [submittingAdminProf, setSubmittingAdminProf] = useState(false);

  const registerOwnerAsProfessional = async () => {
    if (!business?.id || !userId || submittingAdminProf) return;
    try {
      setSubmittingAdminProf(true);
      const userData = await fetchUserName(userId);
      const name = String(userData?.name || '').trim() || 'PROFISSIONAL';
      await insertProfessional({
        business_id: business.id,
        user_id: userId,
        name,
        status: 'active',
      });
      await uiAlert('dashboard.professional_updated', 'success');
      await reloadProfessionals();
    } catch (err) {
      const billingKey = getBillingErrorKey(err);
      if (billingKey) await uiAlert(billingKey, 'warning');
      else await uiAlert('dashboard.professional_update_error', 'error');
    } finally {
      setSubmittingAdminProf(false);
    }
  };

  const toggleStatusProfessional = async (p) => {
    const lockKey = `professional-status:${p?.id || 'item'}`;
    if (!lockAction(lockKey)) return;
    if (!await checkProfessionalAccess(p.id)) {
      unlockAction(lockKey);
      return;
    }
    try {
      const newStatus = p.status === 'active' ? 'inactive' : 'active';
      if (newStatus === 'inactive') {
        const confirmed = await uiConfirm('dashboard.professional_inactivate_confirm', 'warning');
        if (!confirmed) return;
      }
      await updateProfessionalStatus(
        p.id,
        business.id,
        newStatus
      );
      await uiAlert(newStatus === 'active' ? 'dashboard.professional_activated' : 'dashboard.professional_inactivated', 'success');
      await reloadProfessionals();
    } catch (error) {
      const msg = String(error?.message || '');
      if (msg.includes('professional_future_bookings_blocked')) {
        await uiAlert('dashboard.professional_future_bookings_blocked', 'warning');
      } else {
        await uiAlert('dashboard.professional_toggle_error', 'error');
      }
    } finally {
      unlockAction(lockKey);
    }
  };

  const deleteProfessional = async (p) => {
    const lockKey = `professional-delete:${p?.id || 'item'}`;
    if (!lockAction(lockKey)) return;
    if (!await checkProfessionalAccess(p.id)) {
      unlockAction(lockKey);
      return;
    }
    const isSelfProfessional = Boolean(p?.user_id && p.user_id === userId && business?.owner_id === userId);
    const ok = await uiConfirm(
      isSelfProfessional ? 'dashboard.professional_self_delete_confirm' : 'dashboard.professional_delete_confirm',
      'warning'
    );
    if (!ok) {
      unlockAction(lockKey);
      return;
    }
    try {
      await deletePartnerProfessional(p.id);
      await uiAlert(isSelfProfessional ? 'dashboard.professional_self_deleted' : 'dashboard.professional_deleted', 'success');
      const profs = await reloadProfessionals();
      if (profs?.length) await reloadServices(business.id, profs.map((item) => item.id));
      else await reloadServices(business.id, []);
    } catch (error) {
      const requestKey = getRequestErrorKey(error);
      const msg = String(error?.message || '');
      if (msg.includes('professional_future_bookings_blocked')) await uiAlert('dashboard.professional_future_bookings_blocked', 'warning');
      else if (requestKey) await uiAlert(requestKey, 'warning');
      else await uiAlert('dashboard.professional_delete_error', 'error');
    } finally {
      unlockAction(lockKey);
    }
  };

  const updateProfessional = async (e) => {
    e.preventDefault();
    if (submittingProfessional) return;
    try {
      setSubmittingProfessional(true);
      if (!await checkProfessionalAccess(editingProfessionalId)) return;
      const availability = Array.isArray(formProfessional.availability) ? formProfessional.availability : [];
      const activeDays = getWorkingDaysFromAvailability(availability);
      if (!activeDays.length) throw new Error('professional_availability_no_active_days');
      for (const h of availability) {
        if (h.is_active === false) continue;
        const start = timeToMinutes(h.start_time);
        const end = timeToMinutes(h.end_time);
        const breakStart = h.break_start_time ? timeToMinutes(h.break_start_time) : null;
        const breakEnd = h.break_end_time ? timeToMinutes(h.break_end_time) : null;
        if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end) throw new Error('invalid_professional_availability');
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
        await uiAlert('alerts.text_too_long', 'warning', { field: 'Nome', limit: FIELD_LIMITS.professionals_name });
        return;
      }
      if (exceedsFieldLimit(payload.occupation, FIELD_LIMITS.professionals_occupation)) {
        await uiAlert('alerts.text_too_long', 'warning', { field: 'Ocupação', limit: FIELD_LIMITS.professionals_occupation });
        return;
      }
      await updateProfessionalWithAvailability(editingProfessionalId, payload);
      await uiAlert('dashboard.professional_updated', 'success');
      setShowEditProfessional(false);
      setEditingProfessionalId(null);
      await reloadProfessionals();
    } catch (e) {
      const msg = String(e?.message || '');
      if (msg.includes('invalid_professional_availability') || msg.includes('professional_availability_no_active_days')) await uiAlert('dashboard.professional_update_error', 'error');
      else if (msg.includes('professional_break_blocked')) await uiAlert('dashboard.professional_break_blocked', 'error');
      else if (msg.includes('professional_day_blocked')) await uiAlert('dashboard.professional_day_blocked', 'error');
      else if (msg.includes('professional_schedule_blocked')) await uiAlert('dashboard.professional_schedule_blocked', 'error');
      else await uiAlert('dashboard.professional_update_error', 'error');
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
    try {
      await approvePartnerProfessional(prof.id, business.id);
      await uiAlert('dashboard.professional_approved', 'success');
      await reloadProfessionals();
    } catch (err) {
      const billingKey = getBillingErrorKey(err);
      const requestKey = getRequestErrorKey(err);
      if (billingKey) await uiAlert(billingKey, 'warning');
      else if (requestKey) await uiAlert(requestKey, 'warning');
      else await uiAlert('dashboard.partner_approve_error', 'error');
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
