import { useState } from 'react';
import { SEO_TITLE_LIMIT, SEO_DESCRIPTION_LIMIT, normalizeSeoText } from '../../../utils/businessSeoRules';
import { supabase } from '../../../supabase';
import { toUpperClean } from '../utils';
import {
  deleteGalleryItem,
  enqueueGalleryOrphanDelete,
  deleteBusinessSafely,
  insertGalleryItem,
  updateBusinessInfo,
  updateBusinessLogo,
  updateBusinessTheme,
} from '../api/dashboardApi';
import { convertImageToWebp, isImageFile, MEDIA_LIMITS } from '../../../utils/media';
import { normalizeBrazilPhone } from '../../../utils/phone';
import { getRequestErrorKey } from '../../../utils/requestError';
import { withAuthRetry } from '../../../utils/authSession';

export function useDashboardBusinessMutations({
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
}) {
  const [logoUploading, setLogoUploading] = useState(false);
  const [infoSaving, setInfoSaving] = useState(false);
  const [themeSaving, setThemeSaving] = useState(false);
  const [galleryUploading, setGalleryUploading] = useState(false);
  const [deletingBusiness, setDeletingBusiness] = useState(false);

  const cleanText = (value) => String(value || '').trim();
  const onlyDigits = (value) => cleanText(value).replace(/\D/g, '');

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

  const uploadLogoBusiness = async (file) => {
    if (!file || !userId || logoUploading) return;
    if (!(await ensureOwnerAction())) return false;
    let uploadedLogoPath = null;
    try {
      setLogoUploading(true);
      if (!isImageFile(file)) throw new Error('Formato invalido.');
      if (file.size > MEDIA_LIMITS.logoInputBytes) {
        await uiAlert('dashboard.logo_too_large', 'error', { maxMb: 3 });
        return false;
      }
      const convertedFile = await convertImageToWebp(file, { maxDimension: MEDIA_LIMITS.logoMaxDimension });
      const oldPath = business?.logo_path || null;
      const filePath = `${business.id}/logo.webp`;
      const { error: upErr } = await withAuthRetry(
        () => supabase.storage.from('logos').upload(filePath, convertedFile, { upsert: true, contentType: convertedFile.type }),
        10000,
        'logo-upload'
      );
      if (upErr) throw upErr;
      uploadedLogoPath = filePath;
      await updateBusinessLogo(business.id, userId, { logo_path: filePath });
      uploadedLogoPath = null;
      if (oldPath && String(oldPath).replace(/^logos\//, '') !== filePath) {
        const normalizedOldPath = String(oldPath).replace(/^logos\//, '');
        try {
          await withAuthRetry(
            () => supabase.storage.from('logos').remove([normalizedOldPath]),
            6000,
            'logo-remove-old'
          );
        } catch (removeError) {
          console.warn('Falha ao remover logo antigo imediatamente; limpeza ja foi enfileirada pelo banco.', removeError);
        }
      }
      await uiAlert('dashboard.logo_updated', 'success');
      await reloadBusiness();
      return true;
    } catch {
      if (uploadedLogoPath) {
        try {
          const { error: queueError } = await withAuthRetry(
            () => supabase.rpc('enqueue_owned_orphan_storage_delete', {
              p_bucket: 'logos',
              p_path: uploadedLogoPath,
            }),
            6000,
            'logo-enqueue-orphan-delete'
          );
          if (queueError) throw queueError;
        } catch (queueError) {
          console.warn('Falha ao enfileirar limpeza de logo sem vinculo.', queueError);
        }
      }
      await uiAlert('dashboard.logo_update_error', 'error');
    } finally {
      setLogoUploading(false);
    }
  };

  const saveBusinessInfo = async () => {
    if (infoSaving) return false;
    if (!(await ensureOwnerAction())) return false;
    try {
      setInfoSaving(true);
      const phone = normalizeBrazilPhone(formInfo.phone);
      if (phone === null) {
        await uiAlert('dashboard.business_phone_invalid', 'error');
        return false;
      }
      const about = String(formInfo.about || '').trim();
      if (about.length > 150) {
        await uiAlert('dashboard.business_description_too_long', 'error');
        return false;
      }
      const announcement = String(formInfo.announcement || '').trim().toUpperCase();
      if (Array.from(announcement).length > 30) {
        await uiAlert('dashboard.business_announcement_too_long', 'error');
        return false;
      }
      const seoTitle = normalizeSeoText(formInfo.meta_title);
      const seoDescription = normalizeSeoText(formInfo.meta_description);
      if (Array.from(seoTitle).length > SEO_TITLE_LIMIT || Array.from(seoDescription).length > SEO_DESCRIPTION_LIMIT) {
        await uiAlert('dashboard.business_seo_too_long', 'error');
        return false;
      }
      const payload = {
        name: toUpperClean(formInfo.name),
        meta_title: seoTitle || null,
        meta_description: seoDescription || null,
        about,
        announcement: announcement || null,
        phone: phone || null,
        zip_code: onlyDigits(formInfo.zip_code) || null,
        street: cleanText(formInfo.street) || null,
        number: cleanText(formInfo.number) || null,
        complement: cleanText(formInfo.complement) || null,
        neighborhood: cleanText(formInfo.neighborhood) || null,
        city: cleanText(formInfo.city) || null,
        state: cleanText(formInfo.state).toUpperCase() || null,
        instagram: String(formInfo.instagram || '').trim() || null,
        facebook: String(formInfo.facebook || '').trim() || null,
      };
      await updateBusinessInfo(business.id, userId, payload);
      await uiAlert('dashboard.business_info_updated', 'success');
      await reloadBusiness();
      return true;
    } catch {
      await uiAlert('dashboard.business_info_update_error', 'error');
      return false;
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
    if (!(await ensureOwnerAction())) return false;
    try {
      setGalleryUploading(true);
      const selectedFiles = Array.from(files);
      let addedCount = 0;
      let invalidFormatCount = 0;
      let tooLargeCount = 0;
      let failedCount = 0;

      for (const file of selectedFiles) {
        if (!isImageFile(file)) {
          invalidFormatCount += 1;
          continue;
        }
        if (file.size > MEDIA_LIMITS.galleryInputBytes) {
          tooLargeCount += 1;
          continue;
        }

        let convertedFile = null;
        try {
          convertedFile = await convertImageToWebp(file, { maxDimension: MEDIA_LIMITS.galleryMaxDimension });
        } catch {
          failedCount += 1;
          continue;
        }

        const filePath = `${business.id}/${crypto.randomUUID()}.webp`;
        let uploaded = false;
        try {
          const { error: upErr } = await withAuthRetry(
            () => supabase.storage.from('galleries').upload(filePath, convertedFile, { upsert: true, contentType: convertedFile.type }),
            10000,
            'gallery-upload'
          );
          if (upErr) throw upErr;
          uploaded = true;
          await insertGalleryItem(business.id, filePath);
          addedCount += 1;
        } catch (uploadError) {
          failedCount += 1;
          if (!uploaded) continue;
          try {
            const { error: removeError } = await withAuthRetry(
              () => supabase.storage.from('galleries').remove([filePath]),
              6000,
              'gallery-remove-orphan'
            );
            if (removeError) throw removeError;
          } catch (removeError) {
            try {
              await enqueueGalleryOrphanDelete(business.id, filePath);
            } catch (queueError) {
              console.warn('Falha ao enfileirar limpeza de imagem orfa da galeria.', queueError || removeError || uploadError);
            }
          }
        }
      }

      if (addedCount > 0) await reloadGallery();

      const rejectedCount = invalidFormatCount + tooLargeCount + failedCount;
      if (addedCount > 0 && rejectedCount > 0) {
        await uiAlert('dashboard.gallery_partial_upload', 'warning');
      } else if (addedCount > 0) {
        await uiAlert('dashboard.gallery_updated', 'success');
      } else if (invalidFormatCount > 0 && tooLargeCount === 0 && failedCount === 0) {
        await uiAlert('dashboard.gallery_invalid_format', 'error');
      } else if (tooLargeCount > 0 && invalidFormatCount === 0 && failedCount === 0) {
        await uiAlert('dashboard.gallery_too_large', 'error');
      } else if (failedCount > 0 && invalidFormatCount === 0 && tooLargeCount === 0) {
        await uiAlert('dashboard.gallery_upload_error', 'error');
      } else {
        await uiAlert('dashboard.gallery_no_images_added', 'error');
      }
    } catch {
      await uiAlert('dashboard.gallery_update_error', 'error');
    } finally {
      setGalleryUploading(false);
    }
  };

  const deleteGalleryImage = async (item) => {
    const lockKey = `galeria-excluir:${item?.id || item?.path || 'item'}`;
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
