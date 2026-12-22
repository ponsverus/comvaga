import { ptBR } from '../../feedback/messages/ptBR.js';
import { FIELD_LIMITS, exceedsFieldLimit } from '../../shared/lib/fieldLimits';
import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { ArrowLeft, LogOut, Plus } from 'lucide-react';
import { supabase } from '../../shared/api/supabase';
import { useFeedback } from '../../feedback/useFeedback';
import { withAuthRetry } from '../../shared/lib/auth/authSession';
import { invokeProtectedAction } from '../../shared/api/protectedAction';
import { getRequestErrorKey } from '../../shared/lib/errors/requestError';
import { fetchOwnerBusinessCount } from '../../entities/business/businessesApi';
import AccountDataSection from './AccountDataSection';

export default function ProfessionalAccount({ user, onLogout, professionalRole = null }) {
  const navigate = useNavigate();
  const feedback = useFeedback();
  const [profileName, setProfileName] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);
  const accountEmail = user?.email || '';
  const [previousEmail, setPreviousEmail] = useState(accountEmail);
  const [newEmail, setNewEmail] = useState(accountEmail);
  if (previousEmail !== accountEmail) {
    setPreviousEmail(accountEmail);
    setNewEmail(accountEmail);
  }
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [savingAccountField, setSavingAccountField] = useState(false);
  const [deletingAccount, setDeletingAccount] = useState(false);
  const userId = user?.id;
  const ownerId = professionalRole === 'owner' ? userId : null;
  const [ownership, setOwnership] = useState(null);
  const ownedBusinessStatus = ownerId && ownership?.ownerId === ownerId
    ? ownership.status
    : 'loading';

  const uiAlert = useCallback(async (key, variant = 'info', params = {}) => {
    if (feedback?.showMessage) return feedback.showMessage(key, { variant, ...params });
    return Promise.resolve();
  }, [feedback]);

  const uiConfirm = useCallback(async (key, variant = 'warning') => {
    if (feedback?.confirm) return !!(await feedback.confirm(key, { variant }));
    return false;
  }, [feedback]);

  useEffect(() => {
    if (!ownerId) return;
    let active = true;
    fetchOwnerBusinessCount(ownerId)
      .then((count) => {
        if (active) setOwnership({ ownerId, status: count > 0 ? 'has' : 'none' });
      })
      .catch(() => {
        if (active) setOwnership({ ownerId, status: 'unknown' });
      });
    return () => { active = false; };
  }, [ownerId]);

  useEffect(() => {
    let active = true;
    if (!user?.id) return () => { active = false; };

    (async () => {
      const fallback = String(user?.user_metadata?.name || '').trim();
      try {
        const { data, error } = await withAuthRetry(
          () => supabase
            .from('users')
            .select('name')
            .eq('id', user.id)
            .maybeSingle(),
          6000,
          'professional-account-name'
        );
        if (error) throw error;
        if (active) setProfileName(String(data?.name || fallback).trim());
      } catch {
        if (active) setProfileName(fallback);
      }
    })();

    return () => { active = false; };
  }, [user?.id, user?.user_metadata?.name]);

  const saveProfileName = useCallback(async () => {
    const name = String(profileName || '').trim();
    if (!name) {
      await uiAlert('clientArea.profile_name_required', 'error');
      return false;
    }
    if (exceedsFieldLimit(name, FIELD_LIMITS.users_name)) {
      await uiAlert('alerts.text_too_long', 'warning', { field: ptBR.fieldLabels.name, limit: FIELD_LIMITS.users_name });
      return false;
    }
    try {
      setSavingProfile(true);
      const { error: updErr } = await withAuthRetry(
        () => supabase.from('users').update({ name: name }).eq('id', userId),
        6000,
        'professional-account-name-update'
      );
      if (updErr) throw updErr;
      const { error: metaErr } = await withAuthRetry(
        () => supabase.auth.updateUser({ data: { name: name } }),
        6000,
        'professional-account-auth-name-update'
      );
      if (metaErr) console.warn('Falha ao atualizar metadados do usuario.', metaErr);
      setProfileName(name);
      await uiAlert('clientArea.profile_name_updated', 'success');
      return true;
    } catch {
      await uiAlert('clientArea.profile_name_update_error', 'error');
      return false;
    } finally {
      setSavingProfile(false);
    }
  }, [profileName, uiAlert, userId]);

  const saveEmail = async () => {
    const email = String(newEmail || '').trim();
    if (!email || !email.includes('@')) {
      await uiAlert('dashboard.account_email_invalid', 'error');
      return false;
    }
    try {
      setSavingAccountField(true);
      const { error } = await withAuthRetry(
        () => supabase.auth.updateUser({ email }),
        6000,
        'professional-account-email-update'
      );
      if (error) throw error;
      await uiAlert('dashboard.account_email_update_sent', 'success');
      return true;
    } catch {
      await uiAlert('dashboard.account_email_update_error', 'error');
      return false;
    } finally {
      setSavingAccountField(false);
    }
  };

  const savePassword = async () => {
    const pass = String(newPassword || '');
    const conf = String(confirmPassword || '');
    if (pass.length < 7) {
      await uiAlert('dashboard.account_password_too_short', 'error');
      return false;
    }
    if (pass !== conf) {
      await uiAlert('dashboard.account_password_mismatch', 'error');
      return false;
    }
    try {
      setSavingAccountField(true);
      const { error } = await withAuthRetry(
        () => supabase.auth.updateUser({ password: pass }),
        6000,
        'professional-account-password-update'
      );
      if (error) throw error;
      setNewPassword('');
      setConfirmPassword('');
      await uiAlert('dashboard.account_password_updated', 'success');
      return true;
    } catch {
      await uiAlert('dashboard.account_password_update_error', 'error');
      return false;
    } finally {
      setSavingAccountField(false);
    }
  };

  const deleteAccount = async () => {
    if (deletingAccount) return;
    const confirmed = await uiConfirm('professionalAccount.account_delete_confirm', 'danger');
    if (!confirmed) return;

    try {
      setDeletingAccount(true);
      const { error } = await withAuthRetry(
        () => invokeProtectedAction('delete_professional_account'),
        8000,
        'professional-account-delete'
      );
      if (error) throw error;
      await uiAlert('professionalAccount.account_deleted', 'success');
      const redirectTo = professionalRole === 'partner' ? '/login/parceiro' : '/login';
      try {
        await onLogout?.(redirectTo);
      } catch {
        navigate(redirectTo, { replace: true });
      }
    } catch (error) {
      const raw = `${error?.code || ''} ${error?.message || ''} ${error?.details || ''} ${error?.hint || ''}`.toLowerCase();
      const requestKey = getRequestErrorKey(error);
      if (raw.includes('account_delete_owned_businesses_blocked') || raw.includes('user_delete_owned_business_exists')) {
        await uiAlert('professionalAccount.account_delete_owned_businesses', 'warning');
      } else if (raw.includes('professional_future_bookings_blocked')) {
        await uiAlert('professionalAccount.account_delete_future_bookings', 'warning');
      } else if (requestKey) {
        await uiAlert(requestKey, 'warning');
      } else {
        await uiAlert('professionalAccount.account_delete_error', 'danger');
      }
      setDeletingAccount(false);
    }
  };

  const backLoading = professionalRole === 'owner' && ownedBusinessStatus === 'loading';
  const backPath = professionalRole === 'partner'
    ? '/selecionar-negocio-parceiro'
    : ownedBusinessStatus === 'has' ? '/dashboard' : '/';

  return (
    <div className="min-h-screen bg-black px-4 py-10 text-white">
      <div className="mx-auto w-full max-w-3xl">
        <div className="mb-8 flex items-center justify-between gap-4">
          <Link
            to={backPath}
            aria-disabled={backLoading}
            tabIndex={backLoading ? -1 : undefined}
            onClick={backLoading ? (event) => event.preventDefault() : undefined}
            className={`inline-flex items-center gap-2 text-sm uppercase text-gray-400 transition-colors hover:text-primary ${backLoading ? 'pointer-events-none opacity-50' : ''}`}
          >
            <ArrowLeft className="h-4 w-4" />
            Voltar
          </Link>
          <div className="flex items-center gap-3">
            <img src="/comvaga-logo.png" alt="COMVAGA" className="h-12 w-auto object-contain" />
            {professionalRole !== 'partner' && (
              <button
                type="button"
                onClick={() => onLogout?.()}
                aria-label="Sair"
                className="inline-flex items-center justify-center gap-2 rounded-button bg-red-600 px-4 py-1.5 text-sm font-normal uppercase transition-colors hover:bg-red-700 sm:py-2"
              >
                <LogOut className="h-4 w-4" />
                <span className="hidden sm:inline">Sair</span>
              </button>
            )}
          </div>
        </div>

        <div className="mb-8">
          <h1 className="text-3xl font-normal uppercase tracking-wide">Minha conta</h1>
        </div>

        <div className="overflow-hidden rounded-custom border border-gray-800 bg-dark-100 p-6">
          <AccountDataSection
            userId={userId}
            profileName={profileName}
            setProfileName={setProfileName}
            savingProfile={savingProfile}
            saveProfileName={saveProfileName}
            newEmail={newEmail}
            setNewEmail={setNewEmail}
            savingAccountField={savingAccountField}
            saveEmail={saveEmail}
            newPassword={newPassword}
            setNewPassword={setNewPassword}
            confirmPassword={confirmPassword}
            setConfirmPassword={setConfirmPassword}
            savePassword={savePassword}
          />
        </div>

        <div className="mt-6 flex items-center gap-3">
          {professionalRole !== 'partner' && (
            <button
              type="button"
              onClick={() => navigate('/criar-negocio')}
              className="inline-flex flex-1 items-center justify-center gap-2 rounded-button border border-primary/30 py-3 text-[12px] font-normal uppercase text-primary transition-colors hover:border-primary"
            >
              <Plus className="h-4 w-4" />
              Criar outro
            </button>
          )}
          <button
            type="button"
            onClick={deleteAccount}
            disabled={deletingAccount}
            className="flex-1 rounded-button border border-red-500/30 py-3 text-[12px] font-normal uppercase text-red-400 transition-colors hover:border-red-400 disabled:opacity-50"
          >
            {deletingAccount ? 'Excluindo' : 'Excluir conta'}
          </button>
        </div>
      </div>
    </div>
  );
}
