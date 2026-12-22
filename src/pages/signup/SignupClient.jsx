import UsernameInput from '../../features/accountIdentity/UsernameInput';
import { ptBR } from '../../feedback/messages/ptBR';
import { FIELD_LIMITS, exceedsFieldLimit } from '../../shared/lib/fieldLimits';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { ArrowLeft, Eye, EyeOff } from 'lucide-react';
import { getSignupRequestAlert, requestSignup, SIGNUP_NAME_LIMIT_MESSAGE } from '../../features/signup/signupRequest';
import { useFeedback } from '../../feedback/useFeedback';
import { UserIcon } from '../../shared/ui/icons';


export default function SignupClient() {
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);

  const [formData, setFormData] = useState({ name: '', username: '', email: '', password: '' });

  const navigate = useNavigate();
  const { showMessage } = useFeedback();

  const handleSignup = async (e) => {
    e.preventDefault();
    if (loading) return;

    setLoading(true);

    try {
      const name = String(formData.name || '').trim().replace(/\s+/g, ' ');
      const email = String(formData.email || '').trim().toLowerCase();
      const password = String(formData.password || '');

      if (!name) { showMessage('signupClient.name_required'); return; }
      if (exceedsFieldLimit(name, FIELD_LIMITS.users_name)) {
        showMessage(...SIGNUP_NAME_LIMIT_MESSAGE);
        return;
      }
      if (!email.includes('@')) { showMessage('signupClient.email_invalid'); return; }
      if (password.length < 7) { showMessage('signupClient.password_too_short'); return; }

      await requestSignup({ accountType: 'client', email, name, password, username: formData.username });
      showMessage('signupRequest.received');
      navigate('/login');
    } catch (error) {
      showMessage(...getSignupRequestAlert(error, 'signupClient'));
    } finally {
      setLoading(false);
    }
  };

  const fieldRowClass = 'flex items-center gap-3 px-5 py-3 border-b border-gray-800/50';
  const fieldLabelClass = 'w-[76px] shrink-0 text-sm text-white tracking-wide';
  const fieldInputClass = 'w-full bg-transparent px-0 py-2 text-sm text-white placeholder-gray-600 outline-none focus:text-white';

  return (
    <div className="min-h-screen bg-black text-white flex items-center justify-center p-4 relative overflow-hidden">
      <div className="absolute inset-0 overflow-hidden pointer-events-none">
        <div className="absolute top-1/4 -left-20 w-96 h-96 bg-blue-500/5 rounded-full blur-[120px] animate-pulse"></div>
        <div className="absolute bottom-1/4 -right-20 w-96 h-96 bg-blue-500/5 rounded-full blur-[120px] animate-pulse animation-delay-1s"></div>
      </div>

      <div className="w-full max-w-md relative z-10">
        <Link
          to="/cadastro"
          className="inline-flex items-center gap-2 text-gray-400 hover:text-blue-400 mb-12 transition-colors group"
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

        <form onSubmit={handleSignup} className="relative">
          <div className="text-center mb-10">
            <UserIcon className="mx-auto mb-4 text-blue-400 w-12 h-12" />
            <h1 className="uppercase text-4xl font-normal mb-3 tracking-wide">Criar conta</h1>
            <p className="uppercase text-gray-500 text-base font-normal">Cadastro de <span className="uppercase text-blue-400">Cliente</span></p>
          </div>

          <div className="space-y-5">
            <div className="overflow-hidden rounded-custom border border-gray-800/50 bg-dark-100/40 backdrop-blur-sm">
              <div className={fieldRowClass}>
              <label className={`uppercase ${fieldLabelClass}`}>Seu nome</label>
              <input
                type="text"
                value={formData.name}
                onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                placeholder="Nome completo"
                className={`placeholder:uppercase ${fieldInputClass} uppercase`}
                required
              />
            </div>

              <div className={fieldRowClass}>
                <label className={`uppercase ${fieldLabelClass}`}>{ptBR.identity.label}</label>
                <UsernameInput placeholder={ptBR.identity.signup_placeholder} value={formData.username} onChange={event => setFormData({ ...formData, username: event.target.value })} className={fieldInputClass} />
              </div>

              <div className={fieldRowClass}>
              <label className={`uppercase ${fieldLabelClass}`}>E-mail</label>
              <input
                type="email"
                value={formData.email}
                onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                placeholder="Seu e-mail"
                className={`placeholder:uppercase ${fieldInputClass} uppercase`}
                required
              />
            </div>

              <div className="flex items-center gap-3 px-5 py-3">
              <label className={`uppercase ${fieldLabelClass}`}>Senha</label>
              <div className="relative min-w-0 flex-1">
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={formData.password}
                  onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                  placeholder="Mínimo 7 caracteres"
                  className={`placeholder:uppercase ${fieldInputClass} pr-10`}
                  required
                  minLength={7}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-0 top-1/2 -translate-y-1/2 text-gray-600 hover:text-gray-400 transition-colors"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>
            </div>

            <div className="space-y-2">
              <button
                type="submit"
                disabled={loading}
                className="uppercase w-full py-3 bg-blue-500/10 border border-blue-500/30 hover:border-blue-500/60 hover:bg-blue-500/20 text-blue-400 rounded-full font-normal text-sm tracking-wider transition-all disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {loading ? 'Criando conta...' : 'Criar conta'}
              </button>

              <Link
                to="/login"
                className="flex w-full items-center justify-center rounded-full border border-blue-500/30 bg-transparent py-3 text-center text-sm font-normal uppercase tracking-wider text-blue-400 transition-all hover:border-blue-500/60 hover:text-blue-300"
              >
                Fazer login
              </Link>
            </div>
          </div>
        </form>

        <div className="text-center mt-12">
          <p className="uppercase text-xs text-gray-600 font-normal">
            Ao continuar, você concorda com nossos{' '}
            <Link to="/termos" className="uppercase text-gray-500 hover:text-blue-400 transition-colors">
              Termos de uso
            </Link>
            {' '}E{' '}
            <Link to="/privacidade" className="uppercase text-gray-500 hover:text-blue-400 transition-colors">
              Política de privacidade
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
