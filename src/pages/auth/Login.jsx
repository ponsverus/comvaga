import { ptBR } from '../../feedback/messages/ptBR';
import { signInWithIdentifier } from '../../features/accountIdentity/signIn';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { ArrowLeft, Eye, EyeOff } from 'lucide-react';
import { supabase } from '../../shared/api/supabase';
import { useFeedback } from '../../feedback/useFeedback';
import { fetchUserAccessProfile } from '../../shared/lib/auth/profileAccess';
import {
  getLoginAuthAlertKey,
  getPasswordResetRequestAlertKey,
} from './friendlyErrors';
import { ProfessionalIcon, UserIcon } from '../../shared/ui/icons';

export default function Login({ onLogin, beginAuthFlow, endAuthFlow }) {
  const [step, setStep] = useState(1);
  const [userType, setUserType] = useState(null);
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);

  const [formData, setFormData] = useState({ identifier: '', password: '' });
  const navigate = useNavigate();
  const [resetLoading, setResetLoading] = useState(false);

  const { showMessage } = useFeedback();

  const handleLogin = async (e) => {
    e.preventDefault();
    if (loading) return;

    setLoading(true);
    const authFlowId = beginAuthFlow();
    let signedInWithSession = false;

    try {
      const identifier = String(formData.identifier || '').trim();

      const { data: authData, error: authError } = await signInWithIdentifier({
        identifier,
        password: formData.password,
      });

      if (authError) throw authError;
      signedInWithSession = !!authData?.session;

      const authUser = authData?.user;
      if (!authUser?.id) throw new Error('Falha ao autenticar.');

      const profile = await fetchUserAccessProfile();

      let profileAlertKey;
      if (!profile) {
        profileAlertKey = 'login.profile_not_ready';
      } else if (!userType) {
        profileAlertKey = 'login.account_type_required';
      } else if (profile.type !== userType) {
        profileAlertKey = 'login.account_type_mismatch';
      } else if (userType === 'professional' && profile.professionalRole !== 'owner') {
        profileAlertKey = 'login.partner_use_partner_login';
      }

      if (profileAlertKey) {
        await supabase.auth.signOut();
        showMessage(profileAlertKey);
        return;
      }

      onLogin?.(
        authUser,
        profile.type,
        profile.onboardingStatus,
        profile.accessState,
        profile.professionalRole
      );

    } catch (err) {
      const alertKey = getLoginAuthAlertKey(err);
      if (!signedInWithSession || alertKey !== 'login.profile_access_unavailable') showMessage(alertKey);
      console.error('Login error:', err);
    } finally {
      endAuthFlow(authFlowId);
      setLoading(false);
    }
  };

  const handleForgotPassword = async () => {
    if (resetLoading) return;

    setResetLoading(true);

    try {
      const email = String(formData.identifier || '').trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        showMessage('identity.recovery_email_required');
        return;
      }

      const { error: resetErr } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: `${window.location.origin}/reset-password?next=${encodeURIComponent('/login')}`,
      });

      if (resetErr) throw resetErr;

      showMessage('login.reset_sent');
    } catch (e) {
      showMessage(getPasswordResetRequestAlertKey(e));
      console.error('Password reset request error:', e);
    } finally {
      setResetLoading(false);
    }
  };
  const title = step === 1
    ? 'Bem-vindo de volta'
    : `${userType === 'client' ? 'Cliente' : 'Profissional'}`;

  return (
    <div className="min-h-screen bg-black text-white flex items-center justify-center p-4 relative overflow-hidden">
      <div className="absolute inset-0 overflow-hidden pointer-events-none">
        <div className="absolute top-1/4 -left-20 w-96 h-96 bg-primary/5 rounded-full blur-[120px] animate-pulse" />
        <div
          className="absolute bottom-1/4 -right-20 w-96 h-96 bg-primary/5 rounded-full blur-[120px] animate-pulse animation-delay-1s"
        />
      </div>

      <div className="w-full max-w-md relative z-10">
        <Link
          to="/"
          className="inline-flex items-center gap-2 text-gray-400 hover:text-primary mb-12 transition-colors group"
        >
          <ArrowLeft className="w-4 h-4 group-hover:-translate-x-1 transition-transform" />
          <span className="uppercase text-sm font-normal tracking-wider">Voltar</span>
        </Link>

        <div className="flex justify-center mb-8">
          <img src="/comvaga-logo.png" alt="COMVAGA" className="h-20 w-auto object-contain" />
        </div>

        <div className="relative">
          <div className="text-center mb-10">
            <h1 className="text-4xl font-normal mb-3 tracking-wide uppercase">{title}</h1>
            {step === 1 && (
              <p className="text-gray-500 text-base font-normal">:)</p>
            )}
          </div>

          <>
              {step === 1 ? (
                <div className="grid grid-cols-2 gap-5">
                  <button
                    onClick={() => { setUserType('client'); setStep(2); }}
                    className="group relative bg-dark-100/40 border border-gray-800/50 rounded-custom p-8 hover:border-blue-500/50 hover:bg-dark-100/60 transition-all overflow-hidden backdrop-blur-sm"
                  >
                    <div className="absolute inset-0 bg-blue-500/0 group-hover:bg-blue-500/5 transition-all" />
                    <div className="relative">
                      <UserIcon className="mx-auto mb-4 text-blue-400 w-10 h-10 group-hover:scale-110 transition-transform" />
                      <div className="uppercase font-normal text-lg tracking-wide mb-1">Cliente</div>
                      <div className="uppercase text-xs text-gray-500">Agendar trabalho</div>
                    </div>
                  </button>

                  <button
                    onClick={() => { setUserType('professional'); setStep(2); }}
                    className="group relative bg-dark-100/40 border border-gray-800/50 rounded-custom p-8 hover:border-primary/50 hover:bg-dark-100/60 transition-all overflow-hidden backdrop-blur-sm"
                  >
                    <div className="absolute inset-0 bg-primary/0 group-hover:bg-primary/5 transition-all" />
                    <div className="relative">
                      <ProfessionalIcon className="mx-auto mb-4 text-primary w-10 h-10 group-hover:scale-110 transition-transform" />
                      <div className="uppercase font-normal text-lg tracking-wide mb-1">Profissional</div>
                      <div className="uppercase text-xs text-gray-500">Gerenciar negócio</div>
                    </div>
                  </button>
                </div>
              ) : (
                <form onSubmit={handleLogin} className="space-y-5">
                  <div className="flex items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => setStep(1)}
                      className="uppercase inline-flex items-center gap-1.5 text-xs text-gray-500 hover:text-primary transition-colors group"
                    >
                      <ArrowLeft className="w-3 h-3 group-hover:-translate-x-0.5 transition-transform" />
                      Trocar tipo
                    </button>
                    <button
                      type="button"
                      onClick={handleForgotPassword}
                      disabled={resetLoading}
                      className="inline-flex shrink-0 items-center justify-center rounded-full border border-yellow-500/40 bg-transparent px-4 py-1.5 text-xs font-normal uppercase text-yellow-400 transition-colors hover:border-yellow-500 hover:text-yellow-300 disabled:opacity-50"
                    >
                      {resetLoading ? 'Enviando...' : 'Trocar senha'}
                    </button>
                  </div>

                  <div className="overflow-hidden rounded-custom border border-gray-800 bg-dark-100/50 backdrop-blur-sm">
                    <div className="flex items-center gap-3 border-b border-gray-800 px-5 py-3">
                      <label className="uppercase w-[76px] shrink-0 text-sm tracking-wide text-white-500">{ptBR.identity.login_label}</label>
                      <input
                        type="text"
                        placeholder={ptBR.identity.login_placeholder}
                        value={formData.identifier}
                        onChange={(e) => setFormData({ ...formData, identifier: e.target.value })}
                        className="placeholder:uppercase w-full bg-transparent px-0 py-2 text-sm uppercase text-white placeholder-gray-600 outline-none focus:text-white"
                        required
                      />
                    </div>
                    <div className="flex items-center gap-3 px-5 py-3">
                      <label className="uppercase w-[76px] shrink-0 text-sm tracking-wide text-white-500">Senha</label>
                      <div className="relative min-w-0 flex-1">
                      <input
                        type={showPassword ? 'text' : 'password'}
                        placeholder="••••••••"
                        value={formData.password}
                        onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                        className="w-full bg-transparent px-0 py-2 pr-10 text-sm text-white placeholder-gray-600 outline-none focus:text-white"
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
                    </div>
                  </div>

                  <div className="space-y-2">
                    <button
                      disabled={loading}
                      className="uppercase w-full py-4 bg-gradient-to-r from-primary to-yellow-600 text-black font-normal rounded-button hover:shadow-lg hover:shadow-primary/20 hover:scale-[1.02] transition-all disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:scale-100 relative overflow-hidden group"
                    >
                      <div className="absolute inset-0 -translate-x-full group-hover:translate-x-full transition-transform duration-1000 bg-gradient-to-r from-transparent via-white/20 to-transparent" />
                      {loading ? (
                        <span className="uppercase flex items-center justify-center gap-2">
                          <div className="w-4 h-4 border-2 border-black/30 border-t-black rounded-full animate-spin" />
                          Entrando...
                        </span>
                      ) : (
                        'Entrar'
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => navigate(userType === 'client' ? '/cadastro/cliente' : '/cadastro/profissional')}
                      className="w-full rounded-button border border-primary/30 bg-transparent py-4 text-sm font-normal uppercase text-primary transition-all hover:border-primary hover:text-yellow-500"
                    >
                      Criar conta
                    </button>
                  </div>
                </form>
              )}
          </>
        </div>

        <div className="text-center mt-12">
          <p className="uppercase text-xs text-gray-600 font-normal">
            Ao continuar, você concorda com nossos{' '}
            <Link to="/termos" className="uppercase text-gray-500 hover:text-primary transition-colors">
              Termos de uso
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
