import { signInWithIdentifier } from '../../features/accountIdentity/signIn';
import { clearBookingIntent } from '../../features/booking/bookingIntent';
import { useState } from 'react';
import { useNavigate, Link } from 'react-router';
import { Eye, EyeOff } from 'lucide-react';
import { supabase } from '../../shared/api/supabase';
import { ptBR } from '../../feedback/messages/ptBR';
import { useFeedback } from '../../feedback/useFeedback';
import { fetchUserAccessProfile } from '../../shared/lib/auth/profileAccess';
import { getPartnerLoginAlert, getPasswordResetRequestAlertKey } from './friendlyErrors';

const msgs = ptBR.partnerLogin;


function FieldRow({ label, children, last = false }) {
  return (
    <div className={`flex items-center gap-3 px-5 py-3 ${last ? '' : 'border-b border-gray-800'}`}>
      <label className="w-[76px] shrink-0 text-sm tracking-wide text-gray-500 uppercase">{label}</label>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

const fieldInputClass = 'w-full bg-transparent px-0 py-2 text-sm text-white placeholder-gray-600 outline-none focus:text-white';

export default function PartnerLogin({ onLogin, beginAuthFlow, endAuthFlow }) {
  const navigate = useNavigate();
  const feedback = useFeedback();

  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [resetLoading, setResetLoading] = useState(false);

  const showPartnerAlert = (msg) => {
    feedback.showCustom({
      title: msgs.alert_title,
      body: msg.body,
      variant: msg.variant,
      screen: msg.variant === 'success' ? 'light' : 'dark',
      buttonText: ptBR.alerts.actions.ok,
    });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();

    const emailClean = identifier.trim().toLowerCase();

    if (!emailClean) return showPartnerAlert(msgs.identifier_required);
    if (password.length < 7) return showPartnerAlert(msgs.password_too_short);

    setLoading(true);
    const authFlowId = beginAuthFlow();
    let signedInWithSession = false;

    try {
      const { data: signInData, error: signInErr } = await signInWithIdentifier({
        identifier: emailClean,
        password: password,
      });

      if (signInErr) throw signInErr;
      signedInWithSession = !!signInData?.session;

      const uid = signInData?.user?.id;
      if (!uid) throw new Error(msgs.auth_error.body);

      const accessProfile = await fetchUserAccessProfile();
      if (!accessProfile) {
        await supabase.auth.signOut();
        return showPartnerAlert(msgs.profile_not_ready);
      }
      if (accessProfile.type !== 'professional') {
        await supabase.auth.signOut();
        return showPartnerAlert(msgs.not_partner);
      }

      if (accessProfile.professionalRole === 'owner') {
        await supabase.auth.signOut();
        return showPartnerAlert(ptBR.partnerSignup.owner_cannot_request_partner_access);
      }

      if (accessProfile.professionalRole !== 'partner') {
        await supabase.auth.signOut();
        return showPartnerAlert(msgs.not_partner);
      }

      onLogin(
        signInData.user,
        'professional',
        accessProfile.onboardingStatus,
        accessProfile.accessState,
        'partner'
      );
      clearBookingIntent();
      navigate('/selecionar-negocio-parceiro', { replace: true });
    } catch (e2) {
      const alert = getPartnerLoginAlert(e2, msgs);
      if (!signedInWithSession || alert !== msgs.profile_access_unavailable) showPartnerAlert(alert);
      console.error('Partner login error:', e2);
    } finally {
      endAuthFlow(authFlowId);
      setLoading(false);
    }
  };

  const handleForgotPassword = async () => {
    if (resetLoading) return;
    const emailClean = identifier.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailClean)) {
      feedback.showMessage('identity.recovery_email_required');
      return;
    }
    setResetLoading(true);
    try {
      const { error: resetErr } = await supabase.auth.resetPasswordForEmail(emailClean, {
        redirectTo: `${window.location.origin}/reset-password?next=${encodeURIComponent('/login/parceiro')}`,
      });
      if (resetErr) throw resetErr;
      showPartnerAlert(msgs.reset_sent);
    } catch (error) {
      if (getPasswordResetRequestAlertKey(error) === 'alerts.rate_limit_exceeded') {
        showPartnerAlert(msgs.rate_limit_exceeded);
      } else {
        showPartnerAlert(msgs.reset_error);
      }
    } finally {
      setResetLoading(false);
    }
  };
  return (
    <div className="min-h-screen bg-black flex items-center justify-center p-4">
      <div className="w-full max-w-md">
        <div className="text-center mb-8">
          <img src="/comvaga-logo.png" alt="COMVAGA" className="h-20 w-auto object-contain mx-auto mb-4" />
          <h1 className="text-3xl font-normal text-white uppercase">Login parceiro</h1>
          <p className="uppercase text-gray-500 text-sm mt-2 font-normal">Acesse sua central de negócios</p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-5">
          <div className="flex items-center justify-end">
            <button
              type="button"
              onClick={handleForgotPassword}
              disabled={resetLoading}
              className="inline-flex shrink-0 items-center justify-center rounded-full border border-yellow-500/40 bg-transparent px-4 py-1.5 text-xs font-normal uppercase text-yellow-400 transition-colors hover:border-yellow-500 hover:text-yellow-300 disabled:opacity-50"
            >
              {resetLoading ? 'Enviando...' : 'Trocar senha'}
            </button>
          </div>

          <div className="overflow-hidden rounded-custom border border-gray-800 bg-dark-100">
            <FieldRow label={ptBR.identity.login_label}>
              <input
                type="text"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder={ptBR.identity.login_placeholder}
                className={`placeholder:uppercase ${fieldInputClass} uppercase`}
                required
              />
            </FieldRow>

            <FieldRow label="Senha" last>
              <div className="relative min-w-0">
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className={`${fieldInputClass} pr-10`}
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-0 top-1/2 -translate-y-1/2 text-gray-500 transition-colors hover:text-gray-300"
                >
                  {showPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                </button>
              </div>
            </FieldRow>
          </div>

          <div className="space-y-2">
            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 bg-gradient-to-r from-primary to-yellow-600 text-black rounded-button font-normal uppercase disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {loading ? 'Entrando...' : 'Entrar'}
            </button>

            <Link
              to="/cadastro/parceiro"
              className="flex w-full items-center justify-center rounded-button border border-primary/30 bg-transparent py-3 text-sm font-normal uppercase tracking-wider text-primary transition-all hover:border-primary hover:text-yellow-500"
            >
              Solicitar acesso
            </Link>
          </div>
        </form>
      </div>
    </div>
  );
}
