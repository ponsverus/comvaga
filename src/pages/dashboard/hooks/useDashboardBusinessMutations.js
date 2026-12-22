import { normalizeSocialProfileUrl } from '../../../shared/lib/socialProfiles.js';
import { ptBR } from '../../../feedback/messages/ptBR';
import { useState } from 'react';
import { normalizeSeoText } from '../../../shared/lib/seo/businessSeoRules';
import { FIELD_LIMITS, exceedsFieldLimit, getBusinessFormatError, hasBusinessAnnouncementControlCharacters, normalizeBusinessAddressFields } from '../../../shared/lib/fieldLimits';
import { getBusinessConstraintAlert, getBusinessTextLimitError } from '../../../feedback/businessFieldFeedback';
import { toUpperClean } from '../rules/formValues';
import { deleteGalleryItem } from '../api/dashboardGalleryApi';
import { deleteBusinessSafely, updateBusinessInfo, updateBusinessTheme } from '../api/dashboardBusinessApi';
import { convertImageToWebp, MEDIA_LIMITS } from '../../../shared/lib/media/imageProcessing';
import { uploadMedia } from '../../../shared/lib/media/uploadMedia';
import { getCurrentSession } from '../../../shared/lib/auth/authSession';
import { normalizeBrazilPhone } from '../../../shared/lib/phone';
import { getRequestErrorKey } from '../../../shared/lib/errors/requestError';

export function useDashboardBusinessMutations({
  userId,
  business,
  partnerProfessional,
  getActionScope,
  refreshSavedAction,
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
}) {
  const [logoUploading, setLogoUploading] = useState(false);
  const [infoSaving, setInfoSaving] = useState(false);
  const [themeSaving, setThemeSaving] = useState(false);
  const [galleryUploading, setGalleryUploading] = useState(false);
  const [deletingBusiness, setDeletingBusiness] = useState(false);

  const cleanText = (value) => String(value || '').trim();

  const ensureOwnerAction = async () => {
    if (!business?.id) {
      await uiAlert('alerts.business_not_loaded', 'error');
      return false;
    }
    if (partnerProfessional) {
      await uiAlert('dashboard.partner_access_restricted', 'warning');
      return false;
    }
    return true;
  };

  const { business: businessLabel, gallery: galleryLabel } = ptBR.alerts.action_refresh_targets;
  const refreshBusiness = (successKey, isCurrent) => refreshSavedAction({
    successKey,
    label: businessLabel,
    refresh: () => reloadBusiness(business.id, isCurrent),
    isCurrent,
  });

  const reportUploadAfterLeaving = async (key) => {
    const session = await getCurrentSession().catch(() => null);
    if (userId && session?.user?.id === userId) {
      await uiAlert(key, 'warning');
    }
  };

  const uploadLogoBusiness = async (file) => {
    if (!file || !userId || logoUploading) return;
    const isCurrent = getActionScope();
    if (!(await ensureOwnerAction())) return false;
    try {
      setLogoUploading(true);
      let uploadStarted = false;
      try {
        if (file.size > MEDIA_LIMITS.logoInputBytes) {
          await uiAlert('dashboard.logo_too_large', 'error');
          return false;
        }
        const convertedFile = await convertImageToWebp(file, { maxDimension: MEDIA_LIMITS.logoMaxDimension });
        if (!isCurrent()) return;
        uploadStarted = true;
        await uploadMedia('logo', convertedFile, business.id);
      } catch (error) {
        if (!isCurrent()) {
          if (uploadStarted) await reportUploadAfterLeaving('dashboard.logo_upload_unconfirmed');
          return;
        }
        const alertKey = {
          invalid_image: 'dashboard.logo_invalid_format',
          image_too_large: 'dashboard.logo_too_large',
          image_dimensions_too_large: 'alerts.image_dimensions_too_large',
          rate_limit_exceeded: 'alerts.rate_limit_exceeded',
        }[error?.code] || 'dashboard.logo_update_error';
        await uiAlert(alertKey, 'error');
        return;
      }
      await refreshBusiness('dashboard.logo_updated', isCurrent);
      return true;
    } finally {
      setLogoUploading(false);
    }
  };

  const saveBusinessInfo = async () => {
    if (infoSaving) return false;
    const isCurrent = getActionScope();
    if (!(await ensureOwnerAction())) return false;
    try {
      setInfoSaving(true);
      try {
        const phone = normalizeBrazilPhone(formInfo.phone);
        if (phone === null) {
          await uiAlert('dashboard.business_phone_invalid', 'error');
          return false;
        }
        const about = String(formInfo.about || '').trim();
        if (exceedsFieldLimit(about, FIELD_LIMITS.businesses_about)) {
          await uiAlert('dashboard.business_description_too_long', 'error');
          return false;
        }
        const announcement = String(formInfo.announcement || '').trim().toUpperCase();
        if (exceedsFieldLimit(announcement, FIELD_LIMITS.businesses_announcement)) {
          await uiAlert('dashboard.business_announcement_too_long', 'error');
          return false;
        }
        if (hasBusinessAnnouncementControlCharacters(announcement)) {
          await uiAlert('alerts.business_announcement_invalid', 'warning');
          return false;
        }
        const seoTitle = normalizeSeoText(formInfo.meta_title);
        const seoDescription = normalizeSeoText(formInfo.meta_description);
        if (exceedsFieldLimit(seoTitle, FIELD_LIMITS.businesses_meta_title) || exceedsFieldLimit(seoDescription, FIELD_LIMITS.businesses_meta_description)) {
          await uiAlert('dashboard.business_seo_too_long', 'error');
          return false;
        }
        const formatError = getBusinessFormatError(formInfo);
        if (formatError) {
          await uiAlert(formatError, 'warning');
          return false;
        }
        const address = normalizeBusinessAddressFields(formInfo);
        const payload = {
          ...address,
          name: toUpperClean(formInfo.name),
          meta_title: seoTitle || null,
          meta_description: seoDescription || null,
          about,
          announcement: announcement || null,
          phone: phone || null,
          street: cleanText(formInfo.street) || null,
          number: cleanText(formInfo.number) || null,
          complement: cleanText(formInfo.complement) || null,
          neighborhood: cleanText(formInfo.neighborhood) || null,
          city: cleanText(formInfo.city) || null,
          instagram: normalizeSocialProfileUrl(formInfo.instagram, 'instagram'),
          facebook: normalizeSocialProfileUrl(formInfo.facebook, 'facebook'),
        };
        const limitError = getBusinessTextLimitError(payload);
        if (limitError) {
          await uiAlert('alerts.text_too_long', 'warning', limitError);
          return false;
        }
        if (!isCurrent()) return false;
        await updateBusinessInfo(business.id, userId, payload);
      } catch (error) {
        if (!isCurrent()) return false;
        const constraintAlert = getBusinessConstraintAlert(error, 'dashboard.business_phone_invalid');
        if (constraintAlert) {
          await uiAlert(constraintAlert.key, 'warning', constraintAlert.params);
        } else {
          await uiAlert('dashboard.business_info_update_error', 'error');
        }
        return false;
      }
      await refreshBusiness('dashboard.business_info_updated', isCurrent);
      return true;
    } finally {
      setInfoSaving(false);
    }
  };

  const saveTheme = async (newTheme) => {
    if (themeSaving) return;
    if (!(await ensureOwnerAction())) return false;
    setFormInfo((prev) => ({ ...prev, theme: newTheme }));
    try {
      setThemeSaving(true);
      const savedTheme = await updateBusinessTheme(business.id, userId, newTheme);
      setBusiness((prev) => (prev ? { ...prev, theme: savedTheme } : prev));
      setFormInfo((prev) => ({ ...prev, theme: savedTheme }));
    } catch {
      setFormInfo((prev) => ({ ...prev, theme: business?.theme || 'dark' }));
      await uiAlert('dashboard.business_info_update_error', 'error');
      return false;
    } finally {
      setThemeSaving(false);
    }
  };

  const deleteBusiness = async () => {
    if (deletingBusiness) return;
    if (!(await ensureOwnerAction())) return false;
    const ok = await uiConfirm('dashboard.business_delete_confirm', 'warning');
    if (!ok) return;
    try {
      setDeletingBusiness(true);
      const result = await deleteBusinessSafely(business.id);
      await uiAlert('dashboard.business_deleted', 'success');

      const remaining = Number(result?.remaining_owner_businesses || 0);

      if (remaining > 1) {
        navigate('/selecionar-negocio', { replace: true });
        return;
      }

      if (remaining === 1) {
        navigate('/dashboard', { replace: true });
        return;
      }

      navigate('/conta-profissional', { replace: true });
    } catch (error) {
      const raw = `${error?.code || ''} ${error?.message || ''} ${error?.details || ''}`.toLowerCase();
      if (raw.includes('business_subscription_active') || raw.includes('subscription_active_before_business_delete')) {
        await uiAlert('dashboard.business_delete_plan_active', 'warning');
        return;
      }
      if (raw.includes('business_future_bookings_blocked')) {
        await uiAlert('dashboard.business_delete_future_bookings', 'warning');
        return;
      }
      const requestKey = getRequestErrorKey(error);
      if (requestKey) await uiAlert(requestKey, 'warning');
      else await uiAlert('dashboard.business_delete_error', 'error');
    } finally {
      setDeletingBusiness(false);
    }
  };

  const uploadGallery = async (files) => {
    if (!files?.length || galleryUploading) return;
    const isCurrent = getActionScope();
    if (!(await ensureOwnerAction())) return false;
    try {
      setGalleryUploading(true);
      const selectedFiles = Array.from(files);
      const interruptedKey = 'dashboard.gallery_upload_interrupted';
      let addedCount = 0;
      let dailyLimit = null;
      const failures = [];

      for (const [index, file] of selectedFiles.entries()) {
        if (!isCurrent()) return reportUploadAfterLeaving(interruptedKey);
        if (file.size > MEDIA_LIMITS.galleryInputBytes) {
          failures.push('image_too_large');
          continue;
        }

        let uploadStarted = false;
        try {
          const convertedFile = await convertImageToWebp(file, { maxDimension: MEDIA_LIMITS.galleryMaxDimension });
          if (!isCurrent()) return reportUploadAfterLeaving(interruptedKey);
          uploadStarted = true;
          await uploadMedia('gallery', convertedFile, business.id);
          addedCount += 1;
        } catch (error) {
          if (!isCurrent()) {
            const lastUpload = uploadStarted && index === selectedFiles.length - 1;
            return reportUploadAfterLeaving(lastUpload ? 'dashboard.gallery_last_upload_unconfirmed' : interruptedKey);
          }
          const code = error?.code || 'gallery_upload_error';
          failures.push(code);
          if (code === 'gallery_daily_limit_reached') {
            dailyLimit = error.dailyLimit;
            break;
          }
          if (code === 'rate_limit_exceeded') break;
        }
      }

      if (!isCurrent()) return;
      const reportUpload = (key, variant, params) => {
        if (addedCount > 0) {
          return refreshSavedAction({
            successKey: key,
            successParams: params,
            label: galleryLabel,
            refresh: () => reloadGallery(business.id, isCurrent),
            isCurrent,
          });
        }
        return params ? uiAlert(key, variant, params) : uiAlert(key, variant);
      };

      if (failures.includes('gallery_daily_limit_reached')) {
        if (Number.isInteger(dailyLimit) && dailyLimit > 0) {
          await reportUpload('dashboard.gallery_daily_limit_reached_with_count', 'warning', { dailyLimit });
        } else {
          await reportUpload('dashboard.gallery_daily_limit_reached', 'warning');
        }
        return;
      }

      if (failures.includes('rate_limit_exceeded')) {
        if (addedCount > 0) {
          await reportUpload('dashboard.gallery_partial_rate_limit', 'warning');
        } else {
          await reportUpload('alerts.rate_limit_exceeded', 'error');
        }
        return;
      }

      if (failures.length > 0 && failures.every((code) =>
        code === 'gallery_upload_pending' || code === 'gallery_upload_expired'
      )) {
        const alertKey = failures.includes('gallery_upload_pending')
          ? 'dashboard.gallery_upload_pending'
          : 'dashboard.gallery_upload_expired';
        await reportUpload(alertKey, 'warning');
        return;
      }

      if (addedCount > 0) {
        const alertKey = failures.length > 0 ? 'dashboard.gallery_partial_upload' : 'dashboard.gallery_updated';
        await reportUpload(alertKey, failures.length > 0 ? 'warning' : 'success');
      } else {
        const [firstFailure] = failures;
        const alertKey = {
          invalid_image: 'dashboard.gallery_invalid_format',
          image_too_large: 'dashboard.gallery_too_large',
          image_dimensions_too_large: 'alerts.image_dimensions_too_large',
          gallery_upload_error: 'dashboard.gallery_upload_error',
        }[firstFailure] || 'dashboard.gallery_upload_error';
        await reportUpload(
          failures.every((failure) => failure === firstFailure)
            ? alertKey
            : 'dashboard.gallery_no_images_added',
          'error',
        );
      }
    } catch {
      if (isCurrent()) await uiAlert('dashboard.gallery_update_error', 'error');
    } finally {
      setGalleryUploading(false);
    }
  };

  const deleteGalleryImage = async (item) => {
    const lockKey = `gallery-delete:${item?.id || item?.path || 'item'}`;
    if (!lockAction(lockKey)) return;
    if (!(await ensureOwnerAction())) {
      unlockAction(lockKey);
      return;
    }
    const ok = await uiConfirm('dashboard.gallery_delete_confirm', 'warning');
    if (!ok) {
      unlockAction(lockKey);
      return;
    }
    try {
      await deleteGalleryItem(item.id);
      setGalleryItems((prev) => prev.filter((x) => x.id !== item.id));
      await uiAlert('dashboard.gallery_image_deleted', 'success');
    } catch {
      await uiAlert('dashboard.gallery_delete_error', 'error');
    } finally {
      unlockAction(lockKey);
    }
  };

  return {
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
  };
}
