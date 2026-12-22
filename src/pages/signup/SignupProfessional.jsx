import UsernameInput from '../../features/accountIdentity/UsernameInput';
import { ptBR } from '../../feedback/messages/ptBR';
import { onlyTrim } from '../../shared/lib/textValues.js';
import { FIELD_LIMITS, exceedsFieldLimit } from '../../shared/lib/fieldLimits';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { ArrowLeft, Eye, EyeOff } from 'lucide-react';
import { getSignupRequestAlert, requestSignup, SIGNUP_NAME_LIMIT_MESSAGE } from '../../features/signup/signupRequest';
import { useFeedback } from '../../feedback/useFeedback';
import { ProfessionalIcon } from '../../shared/ui/icons';
import { DEFAULT_PLAN_CODE, getPlanFromSearch, getSelectedPlanIntent, saveSelectedPlanIntent } from '../../shared/lib/planSelection';


function SignupFieldRow({ label, children, last = false }) {
  return (
    <div className={`flex items-start gap-3 px-5 py-3 ${last ? '' : 'border-b border-gray-800/50'}`}>
      <label className="w-[96px] shrink-0 py-2 text-sm tracking-wide text-white uppercase">{label}</label>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

const fieldInputClass = 'w-full bg-transparent px-0 py-2 text-sm text-white placeholder-gray-600 outline-none focus:text-white';

export default function SignupProfessional() {
  const [searchParams] = useSearchParams();
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [formData, setFormData] = useState({
    name: '', username: '',
    email: '',
    password: '',
  });

  const navigate = useNavigate();
  const { showMessage } = useFeedback();
  const selectedPlanCode = useMemo(
    () => getPlanFromSearch(searchParams) || getSelectedPlanIntent() || DEFAULT_PLAN_CODE,
    [searchParams]
  );

  useEffect(() => {
    saveSelectedPlanIntent(selectedPlanCode);
  }, [selectedPlanCode]);

  const handleSignup = async (e) => {
    e.preventDefault();
    if (loading) return;

    setLoading(true);

    try {
      const name = onlyTrim(formData.name).replace(/\s+/g, ' ');
      const email = onlyTrim(formData.email).toLowerCase();
      const password = String(formData.password || '');
      saveSelectedPlanIntent(selectedPlanCode);

      if (!name) { showMessage('signupProfessional.name_required'); return; }
      if (exceedsFieldLimit(name, FIELD_LIMITS.users_name)) {
        showMessage(...SIGNUP_NAME_LIMIT_MESSAGE);
        return;
      }
      if (!email || !email.includes('@')) { showMessage('signupProfessional.email_invalid'); return; }
      if (password.length < 7) { showMessage('signupProfessional.password_too_short'); return; }

      await requestSignup({ accountType: 'professional', email, name, password, username: formData.username, selectedPlan: selectedPlanCode });
      showMessage('signupRequest.received');
      navigate('/login');
    } catch (error) {
      showMessage(...getSignupRequestAlert(error, 'signupProfessional'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-black text-white py-8 px-4 relative overflow-hidden">
      <div className="absolute inset-0 overflow-hidden pointer-events-none">
        <div className="absolute top-1/4 -left-20 w-96 h-96 bg-primary/5 rounded-full blur-[120px] animate-pulse" />
        <div className="absolute bottom-1/4 -right-20 w-96 h-96 bg-primary/5 rounded-full blur-[120px] animate-pulse animation-delay-1s" />
      </div>

      <div className="relative z-10 w-full max-w-md mx-auto">
        <Link
          to="/cadastro"
          className="inline-flex items-center gap-2 text-gray-400 hover:text-primary mb-12 transition-colors group"
        >
          <ArrowLeft className="w-4 h-4 group-hover:-translate-x-1 transition-transform" />
          <span className="uppercase text-sm font-normal tracking-wider">Voltar</span>
        </Link>

        <div className="flex justify-center mb-8">
          <img
            src="/comvaga-logo.png"
            alt="COMVAGA"
            className="h-24 w-auto object-contain"
          />
        </div>

        <div className="text-center mb-10">
          <ProfessionalIcon className="mx-auto mb-4 text-primary w-12 h-12" />
          <h1 className="uppercase text-4xl font-normal mb-3 tracking-wide">Criar vitrine</h1>
          <p className="uppercase text-gray-500 text-base font-normal">Cadastro de <span className="uppercase text-primary">Profissional</span></p>
        </div>

        <form onSubmit={handleSignup} className="space-y-5">
          <div className="overflow-hidden rounded-custom border border-gray-800/50 bg-dark-100/40 backdrop-blur-sm">
            <SignupFieldRow label="Seu nome">
              <input
                type="text"
                value={formData.name}
                onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                className={`placeholder:uppercase ${fieldInputClass} uppercase`}
                placeholder="Nome completo"
                required
              />
            </SignupFieldRow>

            <SignupFieldRow label={ptBR.identity.label}>
              <UsernameInput placeholder={ptBR.identity.signup_placeholder} value={formData.username} onChange={event => setFormData({ ...formData, username: event.target.value })} className={fieldInputClass} />
            </SignupFieldRow>

            <SignupFieldRow label="E-mail">
              <input
                type="email"
                value={formData.email}
                onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                className={`placeholder:uppercase ${fieldInputClass} uppercase`}
                required
                placeholder="Seu e-mail"
              />
            </SignupFieldRow>

            <SignupFieldRow label="Senha" last>
              <div className="relative min-w-0">
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={formData.password}
                  onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                  className={`placeholder:uppercase ${fieldInputClass} pr-10`}
                  required
                  minLength={7}
                  placeholder="Mínimo 7 caracteres"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-0 top-1/2 -translate-y-1/2 text-gray-600 transition-colors hover:text-gray-400"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </SignupFieldRow>
          </div>

          <div className="space-y-2">
            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-full border border-yellow-500/70 bg-yellow-500 py-3 text-sm font-normal uppercase tracking-wider text-black transition-all hover:border-yellow-400 hover:bg-yellow-400 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {loading ? 'Criando conta...' : 'Continuar'}
            </button>

            <Link
              to="/login"
              className="flex w-full items-center justify-center rounded-full border border-yellow-500/40 bg-transparent py-3 text-sm font-normal uppercase tracking-wider text-yellow-400 transition-all hover:border-yellow-500 hover:text-yellow-300"
            >
              Fazer login
            </Link>
          </div>
        </form>

        <div className="text-center mt-12">
          <p className="uppercase text-xs text-gray-600 font-normal">
            Ao continuar, você concorda com nossos{' '}
            <Link to="/termos" className="uppercase text-gray-500 hover:text-primary transition-colors">
              Termos de uso
            </Link>
            {' '}E{' '}
            <Link to="/privacidade" className="uppercase text-gray-500 hover:text-primary transition-colors">
              Política de privacidade
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
