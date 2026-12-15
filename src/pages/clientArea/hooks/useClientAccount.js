import { ptBR } from '../../../feedback/messages/ptBR.js';
import { FIELD_LIMITS, exceedsFieldLimit } from '../../../shared/lib/fieldLimits';
import { uploadMedia } from '../../../shared/lib/media/uploadMedia';
import { useCallback, useRef, useState } from 'react';
import { convertImageToWebp, MEDIA_LIMITS } from '../../../shared/lib/media/imageProcessing';
import { formatPhoneForDisplay, normalizeBrazilPhone } from '../../../shared/lib/phone';
import { getRequestErrorKey } from '../../../shared/lib/errors/requestError';
import { deleteClientAccount, saveClientEmail, saveClientName, saveClientPassword, saveClientPhone } from '../api/clientAreaApi';

export function useClientAccount({ user, onLogout, navigate, uiAlert, uiConfirm }) {
  const [avatarPath,      setAvatarPath]      = useState(null);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const fileInputRef = useRef(null);

  const [profileName,   setProfileName]   = useState('');
  const [savingProfile, setSavingProfile] = useState(false);

  const accountEmail = user?.email || '';
  const [previousEmail, setPreviousEmail] = useState(accountEmail);
  const [newEmail, setNewEmail] = useState(accountEmail);
  if (previousEmail !== accountEmail) {
    setPreviousEmail(accountEmail);
    setNewEmail(accountEmail);
  }
  const [clientPhone, setClientPhone] = useState('');
  const [newPassword,      setNewPassword]      = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [savingAccountField,    setSavingAccountField]    = useState(false);
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [isEmailVisible,   setIsEmailVisible]   = useState(false);
  const [editingAccount, setEditingAccount] = useState({});
  const [accountFieldBaselines, setAccountFieldBaselines] = useState({});

  const applyProfile = useCallback((profile) => {
    setProfileName(profile.name);
    setAvatarPath(profile.avatarPath);
    setClientPhone(formatPhoneForDisplay(profile.phone) || '');
  }, []);

  const openFilePicker = () => fileInputRef.current?.click();

  const onPickAvatar = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    if (file.size > MEDIA_LIMITS.avatarInputBytes) { uiAlert('clientArea.avatar_too_large', 'error'); return; }
    try {
      setUploadingAvatar(true);
      const convertedFile = await convertImageToWebp(file, { maxDimension: MEDIA_LIMITS.avatarMaxDimension });
      const path = await uploadMedia('avatar', convertedFile);
      setAvatarPath(path);
      uiAlert('clientArea.avatar_updated', 'success');
    } catch (error) {
      const alertKey = {
        invalid_image: 'clientArea.avatar_invalid_format',
        image_too_large: 'clientArea.avatar_too_large',
        image_dimensions_too_large: 'alerts.image_dimensions_too_large',
        rate_limit_exceeded: 'alerts.rate_limit_exceeded',
      }[error?.code] || 'clientArea.avatar_update_error';
      uiAlert(alertKey, 'error');
    } finally {
      setUploadingAvatar(false);
    }
  };

  const saveName = async () => {
    const name = String(profileName || '').trim();
    if (!name) { uiAlert('clientArea.profile_name_required', 'error'); return false; }
    if (exceedsFieldLimit(name, FIELD_LIMITS.users_name)) {
      uiAlert('alerts.text_too_long', 'warning', { field: ptBR.fieldLabels.name, limit: FIELD_LIMITS.users_name });
      return false;
    }
    try {
      setSavingProfile(true);
      await saveClientName(user.id, name);
      uiAlert('clientArea.profile_name_updated', 'success');
      return true;
    } catch {
      uiAlert('clientArea.profile_name_update_error', 'error');
      return false;
    } finally {
      setSavingProfile(false);
    }
  };

  const saveEmail = async () => {
    const email = String(newEmail || '').trim();
    if (!email || !email.includes('@')) { uiAlert('clientArea.account_email_invalid', 'error'); return false; }
    try {
      setSavingAccountField(true);
      await saveClientEmail(email);
      uiAlert('clientArea.account_email_update_sent', 'success');
      return true;
    } catch {
      uiAlert('clientArea.account_email_update_error', 'error');
      return false;
    } finally {
      setSavingAccountField(false);
    }
  };

  const savePhone = async () => {
    const phone = normalizeBrazilPhone(clientPhone);
    if (phone === null) {
      uiAlert('clientArea.phone_invalid', 'error');
      return false;
    }

    try {
      setSavingAccountField(true);
      await saveClientPhone(user.id, phone);
      uiAlert('clientArea.phone_updated', 'success');
      return true;
    } catch (error) {
      if (error?.code === '23514') uiAlert('clientArea.phone_invalid', 'error');
      else uiAlert('clientArea.phone_update_error', 'error');
      return false;
    } finally {
      setSavingAccountField(false);
    }
  };

  const savePassword = async () => {
    const pass = String(newPassword || '');
    const conf = String(confirmPassword || '');
    if (pass.length < 7) { uiAlert('clientArea.account_password_too_short', 'error'); return false; }
    if (pass !== conf)   { uiAlert('clientArea.account_password_mismatch',  'error'); return false; }
    try {
      setSavingAccountField(true);
      await saveClientPassword(pass);
      setNewPassword('');
      setConfirmPassword('');
      uiAlert('clientArea.account_password_updated', 'success');
      return true;
    } catch {
      uiAlert('clientArea.account_password_update_error', 'error');
      return false;
    } finally {
      setSavingAccountField(false);
    }
  };

  const getAccountFieldValue = (field) => {
    if (field === 'name') return String(profileName ?? '');
    if (field === 'email') return String(newEmail ?? '');
    if (field === 'phone') return String(clientPhone ?? '');
    if (field === 'password') return JSON.stringify([newPassword || '', confirmPassword || '']);
    return '';
  };

  const isAccountFieldEditing = (field) => Boolean(editingAccount[field]);
  const accountFieldChanged = (field) => isAccountFieldEditing(field) && accountFieldBaselines[field] !== getAccountFieldValue(field);
  const accountInputStateClass = (editing) => editing ? '' : 'cursor-default text-gray-300 focus:text-gray-300';

  const startAccountEditing = (field) => {
    if (field === 'email') setIsEmailVisible(true);
    setAccountFieldBaselines((current) => ({ ...current, [field]: getAccountFieldValue(field) }));
    setEditingAccount((current) => ({ ...current, [field]: true }));
  };

  const stopAccountEditing = (field) => {
    if (field === 'email') setIsEmailVisible(false);
    setEditingAccount((current) => ({ ...current, [field]: false }));
    setAccountFieldBaselines((current) => {
      const next = { ...current };
      delete next[field];
      return next;
    });
  };

  const saveAccountField = async (field, saveFn) => {
    if (!accountFieldChanged(field)) return;
    const saved = await Promise.resolve(saveFn());
    if (saved !== false) stopAccountEditing(field);
  };

  const handleDeleteClientAccount = async () => {
    if (deletingAccount) return;
    const ok = await uiConfirm('clientArea.account_delete_confirm', 'danger');
    if (!ok) return;

    try {
      setDeletingAccount(true);
      await deleteClientAccount();
      await uiAlert('clientArea.account_deleted', 'success');
      const logoutResult = onLogout?.('/');
      if (logoutResult?.catch) logoutResult.catch(() => {});
      navigate('/', { replace: true });
    } catch (error) {
      const requestKey = getRequestErrorKey(error);
      if (requestKey) {
        await uiAlert(requestKey, 'warning');
        return;
      }
      uiAlert('clientArea.account_delete_error', 'error');
    } finally {
      setDeletingAccount(false);
    }
  };

  return {
    avatarPath,
    uploadingAvatar,
    fileInputRef,
    profileName,
    setProfileName,
    savingProfile,
    newEmail,
    setNewEmail,
    clientPhone,
    setClientPhone,
    newPassword,
    setNewPassword,
    confirmPassword,
    setConfirmPassword,
    savingAccountField,
    deletingAccount,
    isEmailVisible,
    isAccountFieldEditing,
    accountFieldChanged,
    accountInputStateClass,
    startAccountEditing,
    saveAccountField,
    openFilePicker,
    onPickAvatar,
    saveName,
    saveEmail,
    savePhone,
    savePassword,
    handleDeleteClientAccount,
    applyProfile,
  };
}
