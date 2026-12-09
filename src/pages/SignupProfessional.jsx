import { FIELD_LIMITS, exceedsFieldLimit } from '../utils/fieldLimits';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { ArrowLeft, Eye, EyeOff } from 'lucide-react';
import { getSignupRequestAlertKey, requestSignup } from '../utils/signupRequest';
import { useFeedback } from '../feedback/useFeedback';
import { ProfessionalIcon } from '../components/icons';
import { DEFAULT_PLAN_CODE, getPlanFromSearch, getSelectedPlanIntent, saveSelectedPlanIntent } from '../utils/plans';


function onlyTrim(v) {
  return String(v || '').trim();
}

function SignupFieldRow({ label, children, last = false }) {
  return (
    <div className={`flex items-start gap-3 px-5 py-3 ${last ? '' : 'border-b border-gray-800/50'}`}>
      <label className="w-[96px] shrink-0 py-2 text-sm tracking-wide text-white">{label}</label>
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
    name: '',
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
      const name = onlyTrim(formData.name);
      const email = onlyTrim(formData.email).toLowerCase();
      const password = String(formData.password || '');
      saveSelectedPlanIntent(selectedPlanCode);

      if (!name) { showMessage('signupProfessional.name_required'); return; }
      if (exceedsFieldLimit(name, FIELD_LIMITS.personName)) {
        showMessage('alerts.text_too_long', { field: 'Nome', limit: FIELD_LIMITS.personName });
        return;
      }
      if (!email || !email.includes('@')) { showMessage('signupProfessional.email_invalid'); return; }
      if (password.length < 7) { showMessage('signupProfessional.password_too_short'); return; }

      await requestSignup({ accountType: 'professional', email, name, password, selectedPlan: selectedPlanCode });
      showMessage('signupRequest.received');
      navigate('/login');
    } catch (error) {
      showMessage(getSignupRequestAlertKey(error, 'signupProfessional'));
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
          <span className="text-sm font-normal tracking-wider">VOLTAR</span>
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
          <h1 className="text-4xl font-normal mb-3 tracking-wide">CRIAR VITRINE</h1>
          <p className="text-gray-500 text-base font-normal">CADASTRO DE <span className="text-primary">PROFISSIONAL</span></p>
        </div>

        <form onSubmit={handleSignup} className="space-y-5">
          <div className="overflow-hidden rounded-custom border border-gray-800/50 bg-dark-100/40 backdrop-blur-sm">
            <SignupFieldRow label="SEU NOME">
              <input
                type="text"
                value={formData.name}
                onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                className={`${fieldInputClass} uppercase`}
                placeholder="NOME COMPLETO"
                required
              />
            </SignupFieldRow>

            <SignupFieldRow label="E-MAIL">
              <input
                type="email"
                value={formData.email}
                onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                className={`${fieldInputClass} uppercase`}
                required
                placeholder="SEU E-MAIL"
              />
            </SignupFieldRow>

            <SignupFieldRow label="SENHA" last>
              <div className="relative min-w-0">
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={formData.password}
                  onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                  className={`${fieldInputClass} pr-10`}
                  required
                  minLength={7}
                  placeholder="MÍNIMO 7 CARACTERES"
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
              {loading ? 'CRIANDO CONTA...' : 'CONTINUAR'}
            </button>

            <Link
              to="/login"
              className="flex w-full items-center justify-center rounded-full border border-yellow-500/40 bg-transparent py-3 text-sm font-normal uppercase tracking-wider text-yellow-400 transition-all hover:border-yellow-500 hover:text-yellow-300"
            >
              FAZER LOGIN
            </Link>
          </div>
        </form>

        <div className="text-center mt-12">
          <p className="text-xs text-gray-600 font-normal">
            AO CONTINUAR, VOCÊ CONCORDA COM NOSSOS{' '}
            <Link to="/termos" className="text-gray-500 hover:text-primary transition-colors">
              TERMOS DE USO
            </Link>
            {' '}E{' '}
            <Link to="/privacidade" className="text-gray-500 hover:text-primary transition-colors">
              POLÍTICA DE PRIVACIDADE
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
