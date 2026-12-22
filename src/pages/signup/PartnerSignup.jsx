import UsernameInput from '../../features/accountIdentity/UsernameInput';
import { FIELD_LIMITS, exceedsFieldLimit } from '../../shared/lib/fieldLimits';
import { useState } from 'react';
import { useNavigate, Link } from 'react-router';
import { Eye, EyeOff } from 'lucide-react';
import { getSignupRequestAlert, requestSignup, SIGNUP_NAME_LIMIT_MESSAGE } from '../../features/signup/signupRequest';
import { ptBR } from '../../feedback/messages/ptBR';
import { useFeedback } from '../../feedback/useFeedback';

const msgs = ptBR.partnerSignup;

function FieldRow({ label, children, last = false }) {
  return (
    <div className={`flex items-center gap-3 px-5 py-3 ${last ? '' : 'border-b border-gray-800'}`}>
      <label className="w-[82px] shrink-0 text-sm tracking-wide text-gray-500 uppercase">{label}</label>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

const fieldInputClass = 'w-full bg-transparent px-0 py-2 text-sm text-white placeholder-gray-600 outline-none focus:text-white';

export default function PartnerSignup() {
  const navigate = useNavigate();
  const feedback = useFeedback();

  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [showAlert, setShowAlert] = useState(false);

  const showPartnerAlert = (msg) => {
    feedback.showCustom({
      title: msgs.alert_title,
      body: msg.body,
      variant: msg.variant,
      screen: 'dark',
      buttonText: ptBR.alerts.actions.ok,
    });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();

    const cleanedName = name.trim().replace(/\s+/g, ' ');
    const emailClean = email.trim().toLowerCase();

    if (!cleanedName) return showPartnerAlert(msgs.name_required);
    if (exceedsFieldLimit(cleanedName, FIELD_LIMITS.users_name)) {
      feedback.showMessage(...SIGNUP_NAME_LIMIT_MESSAGE);
      return;
    }
    if (!emailClean || !emailClean.includes('@')) return showPartnerAlert(msgs.email_invalid);
    if (password.length < 7) return showPartnerAlert(msgs.password_too_short);

    setLoading(true);

    try {
      await requestSignup({ accountType: 'partner', email: emailClean, name: cleanedName, password, username });
      setShowAlert(true);
    } catch (error) {
      const notice = getSignupRequestAlert(error, 'partnerSignup');
      const [key] = notice;
      if (key.startsWith('partnerSignup.')) {
        showPartnerAlert(msgs[key.split('.')[1]]);
      } else {
        feedback.showMessage(...notice);
      }
    } finally {
      setLoading(false);
    }
  };

  if (showAlert) {
    return (
      <div className="min-h-screen bg-black flex items-center justify-center p-4">
        <div className="w-full max-w-md text-center">
          <div className="w-20 h-20 bg-green-500/20 rounded-full flex items-center justify-center mx-auto mb-6">
            <span className="text-green-400 text-2xl font-normal">:)</span>
          </div>
          <h1 className="text-3xl font-normal text-white uppercase mb-4">{ptBR.signupRequest.received.title}</h1>
          <p className="text-gray-400 font-normal mb-8">{ptBR.signupRequest.received.body}</p>
          <button
            onClick={() => navigate('/login/parceiro')}
            className="w-full py-3 bg-gradient-to-r from-primary to-yellow-600 text-black rounded-button font-normal uppercase"
          >
            OK
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-black flex items-center justify-center p-4">
      <div className="w-full max-w-md">
        <div className="text-center mb-8">
          <img src="/comvaga-logo.png" alt="COMVAGA" className="h-20 w-auto object-contain mx-auto mb-4" />
          <h1 className="text-3xl font-normal text-white uppercase">Cadastro parceiro</h1>
          <p className="uppercase text-gray-500 text-sm mt-2 font-normal">Confirme seu e-mail para continuar</p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-5">
          <div className="overflow-hidden rounded-custom border border-gray-800 bg-dark-100">
            <FieldRow label="Nome">
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Nome profissional"
                className={`placeholder:uppercase ${fieldInputClass} uppercase`}
                required
              />
            </FieldRow>

            <FieldRow label={ptBR.identity.label}>
              <UsernameInput placeholder={ptBR.identity.signup_placeholder} value={username} onChange={event => setUsername(event.target.value)} className={fieldInputClass} />
            </FieldRow>

            <FieldRow label="E-mail">
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Seu e-mail"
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
                  placeholder="Mínimo 7 caracteres"
                  className={`placeholder:uppercase ${fieldInputClass} pr-10`}
                  required
                  minLength={7}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-0 top-1/2 -translate-y-1/2 text-gray-600 transition-colors hover:text-gray-400"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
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
              {loading ? 'Enviando...' : 'Continuar'}
            </button>

            <Link
              to="/login/parceiro"
              className="flex w-full items-center justify-center rounded-button border border-primary/30 bg-transparent py-3 text-sm font-normal uppercase tracking-wider text-primary transition-all hover:border-primary hover:text-yellow-500"
            >
              Fazer login
            </Link>
          </div>
        </form>
      </div>
    </div>
  );
}
