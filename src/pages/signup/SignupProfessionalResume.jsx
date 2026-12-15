import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { ArrowLeft } from 'lucide-react';
import { fetchOwnerResumeData } from '../../features/businessOnboarding/createBusinessApi';
import { useFeedback } from '../../feedback/useFeedback';
import { ptBR } from '../../feedback/messages/ptBR';
import { ProfessionalIcon } from '../../shared/ui/icons';
import { formatPhoneForDisplay } from '../../shared/lib/phone';
import { useProfessionalResumeSubmission } from './hooks/useProfessionalResumeSubmission';

function onlyTrim(v) {
  return String(v || '').trim();
}

function businessLocationFields(business) {
  if (!business) {
    return { street: '', number: '', neighborhood: '', city: '', state: '', zip_code: '', complement: '' };
  }
  return {
    street: onlyTrim(business.street),
    number: onlyTrim(business.number),
    neighborhood: onlyTrim(business.neighborhood),
    city: onlyTrim(business.city),
    state: onlyTrim(business.state),
    zip_code: onlyTrim(business.zip_code),
    complement: onlyTrim(business.complement),
  };
}

function buildResumeForm(business) {
  return {
    businessName: onlyTrim(business?.name),
    urlBusiness: onlyTrim(business?.slug),
    businessType: onlyTrim(business?.business_type),
    phone: formatPhoneForDisplay(business?.phone),
    ...businessLocationFields(business),
  };
}

function ResumeFieldRow({ label, children, last = false }) {
  return (
    <div className={`flex items-start gap-3 px-5 py-3 ${last ? '' : 'border-b border-gray-800/50'}`}>
      <label className="w-[96px] shrink-0 py-2 text-sm tracking-wide text-white uppercase">{label}</label>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

function ResumeSplitRow({ children, last = false }) {
  return (
    <div className={`grid grid-cols-2 ${last ? '' : 'border-b border-gray-800/50'}`}>
      {children}
    </div>
  );
}

function ResumeSplitField({ label, children, divider = false }) {
  return (
    <div className={`flex items-center gap-3 px-5 py-3 ${divider ? 'border-r border-gray-800/50' : ''}`}>
      <label className="w-[62px] shrink-0 text-sm tracking-wide text-white uppercase">{label}</label>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

const fieldInputClass = 'w-full bg-transparent px-0 py-2 text-sm text-white placeholder-gray-600 outline-none focus:text-white';

export default function SignupProfessionalResume({ user, onLogin }) {
  const { showMessage, showSectionFailure } = useFeedback();
  const [booting, setBooting] = useState(true);
  const [profileName, setProfileName] = useState('');
  const [resumeContexts, setResumeContexts] = useState([]);
  const [selectedBusinessId, setSelectedBusinessId] = useState('');
  const [formData, setFormData] = useState({
    businessName: '',
    urlBusiness: '',
    businessType: '',
    phone: '',
    zip_code: '',
    street: '',
    number: '',
    complement: '',
    neighborhood: '',
    city: '',
    state: '',
  });

  useEffect(() => {
    let active = true;

    async function loadResumeData() {
      if (!user?.id) return;

      try {
        const { userData, businessRows } = await fetchOwnerResumeData(user.id);
        if (!active) return;

        const contexts = (businessRows || [])
          .map((business) => ({ business }));

        const initialContext = contexts[0] || null;

        setProfileName(onlyTrim(userData?.name || user?.user_metadata?.name || ''));
        setResumeContexts(contexts);
        setSelectedBusinessId(initialContext?.business?.id || '');
        setFormData(buildResumeForm(initialContext?.business));
      } catch (err) {
        console.error('SignupProfessionalResume load error:', err);
        showMessage('signupProfessional.resume_load_error');
      } finally {
        if (active) setBooting(false);
      }
    }

    loadResumeData();
    return () => { active = false; };
  }, [showMessage, user?.id, user?.user_metadata?.name]);

  const selectBusiness = (businessId) => {
    setSelectedBusinessId(businessId);
    const selectedContext = resumeContexts.find((item) => item.business.id === businessId);
    if (!selectedContext) return;
    setFormData(buildResumeForm(selectedContext.business));
  };

  const generateSlug = (text) => {
    return String(text || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
  };

  const handleBusinessNameChange = (value) => {
    const uppercaseName = value.toUpperCase();
    setFormData((prev) => ({
      ...prev,
      businessName: uppercaseName,
      urlBusiness: generateSlug(uppercaseName),
    }));
  };

  const { awaitingAccess, loading, handleSubmit } = useProfessionalResumeSubmission({
    user, onLogin, showMessage, showSectionFailure, profileName, selectedBusinessId, formData,
    isWaitingRoom: resumeContexts.length === 0,
  });

  if (booting) {
    return (
      <div className="min-h-screen bg-black flex items-center justify-center">
        <div className="text-center">
          <div className="w-16 h-16 border-4 border-primary border-t-transparent rounded-full animate-spin mx-auto mb-4" />
          <div className="uppercase text-primary text-xl">Carregando...</div>
        </div>
      </div>
    );
  }

  const selectClass = 'w-full px-4 py-3 bg-dark-100/40 border border-gray-800/50 rounded-custom text-white placeholder-gray-600 focus:border-primary/50 focus:outline-none focus:bg-dark-100/60 transition-all backdrop-blur-sm text-sm';
  const labelClass = 'block text-sm text-gray-400 mb-2 tracking-wide';
  const isWaitingRoom = !resumeContexts.length;
  const hasMultipleContexts = resumeContexts.length > 1;
  const resumeTitle = isWaitingRoom ? 'Criar vitrine' : 'Retomar vitrine';
  const resumeDescription = isWaitingRoom
    ? 'Finalize os dados do seu negócio para liberar o dashboard.'
    : 'Seu cadastro ficou incompleto. Finalize os dados para liberar o dashboard.';
  const submitLabel = awaitingAccess
    ? ptBR.signupProfessional.continue_to_dashboard
    : isWaitingRoom ? 'Criar vitrine' : 'Finalizar cadastro';

  return (
    <div className="min-h-screen bg-black text-white py-8 px-4 relative overflow-hidden">
      <div className="absolute inset-0 overflow-hidden pointer-events-none">
        <div className="absolute top-1/4 -left-20 w-96 h-96 bg-primary/5 rounded-full blur-[120px] animate-pulse" />
        <div className="absolute bottom-1/4 -right-20 w-96 h-96 bg-primary/5 rounded-full blur-[120px] animate-pulse animation-delay-1s" />
      </div>

      <div className="relative z-10 w-full max-w-2xl mx-auto">
        <Link
          to="/"
          className="inline-flex items-center gap-2 text-gray-400 hover:text-primary mb-12 transition-colors group"
        >
          <ArrowLeft className="w-4 h-4 group-hover:-translate-x-1 transition-transform" />
          <span className="uppercase text-sm font-normal tracking-wider">Voltar</span>
        </Link>

        <div className="flex justify-center mb-8">
          <img src="/comvaga-logo.png" alt="COMVAGA" className="h-24 w-auto object-contain" />
        </div>

        <div className="text-center mb-10">
          <ProfessionalIcon className="mx-auto mb-4 text-primary w-12 h-12" />
          <h1 className="uppercase text-4xl font-normal mb-3 tracking-wide">{awaitingAccess ? ptBR.signupProfessional.access_refresh_failed.title : resumeTitle}</h1>
          <p className="uppercase text-gray-500 text-base font-normal">
            {awaitingAccess ? ptBR.signupProfessional.access_refresh_failed.body : resumeDescription}
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-5">
          <fieldset hidden={awaitingAccess} disabled={awaitingAccess} className="space-y-5">
            {hasMultipleContexts && (
              <div>
                <label className={`uppercase ${labelClass}`}>Qual negócio deseja retomar?</label>
                <select
                  value={selectedBusinessId}
                  onChange={(e) => selectBusiness(e.target.value)}
                  className={selectClass}
                  required
                >
                  {resumeContexts.map((context) => (
                    <option key={context.business.id} value={context.business.id}>
                      {context.business.name || context.business.slug || context.business.id}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="overflow-hidden rounded-custom border border-gray-800/50 bg-dark-100/40 backdrop-blur-sm">
              <ResumeFieldRow label="Seu nome">
                <input
                  type="text"
                  value={profileName}
                  onChange={(e) => setProfileName(e.target.value)}
                  className={`placeholder:uppercase ${fieldInputClass} uppercase`}
                  placeholder="Nome completo"
                  required
                />
              </ResumeFieldRow>

              <ResumeFieldRow label="Nome">
                <input
                  type="text"
                  value={formData.businessName}
                  onChange={(e) => handleBusinessNameChange(e.target.value)}
                  className={`placeholder:uppercase ${fieldInputClass} uppercase`}
                  required
                  placeholder="Nome do negócio"
                />
              </ResumeFieldRow>

              <ResumeFieldRow label="Telefone">
                <input
                  type="tel"
                  value={formData.phone}
                  onChange={(e) => setFormData((prev) => ({ ...prev, phone: e.target.value }))}
                  placeholder="WhatsApp"
                  className={`placeholder:uppercase ${fieldInputClass}`}
                  required
                />
              </ResumeFieldRow>

              <ResumeFieldRow label="Tipo">
                <input
                  type="text"
                  value={formData.businessType}
                  onChange={(e) => setFormData((prev) => ({ ...prev, businessType: e.target.value.toUpperCase() }))}
                  className={`placeholder:uppercase ${fieldInputClass} uppercase`}
                  required
                  placeholder="Ex: barbearia, clínica..."
                />
              </ResumeFieldRow>

              <ResumeFieldRow label="Sua URL">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="shrink-0 text-sm text-gray-600 uppercase">comvaga.com.br/v/</span>
                  <input
                    type="text"
                    value={formData.urlBusiness}
                    onChange={(e) => setFormData((prev) => ({ ...prev, urlBusiness: generateSlug(e.target.value) }))}
                    className={`${fieldInputClass} uppercase`}
                    required
                    pattern="^[a-z0-9]+(?:-[a-z0-9]+)*$"
                  />
                </div>
              </ResumeFieldRow>

              <ResumeSplitRow>
                <ResumeSplitField label="CEP" divider>
                  <input
                    type="text"
                    value={formData.zip_code}
                    onChange={(e) => setFormData((prev) => ({ ...prev, zip_code: e.target.value }))}
                    className={fieldInputClass}
                    required
                  />
                </ResumeSplitField>

                <ResumeSplitField label="Bairro">
                  <input
                    type="text"
                    value={formData.neighborhood}
                    onChange={(e) => setFormData((prev) => ({ ...prev, neighborhood: e.target.value }))}
                    className={fieldInputClass}
                    required
                  />
                </ResumeSplitField>
              </ResumeSplitRow>

              <ResumeSplitRow>
                <ResumeSplitField label="Rua" divider>
                  <input
                    type="text"
                    value={formData.street}
                    onChange={(e) => setFormData((prev) => ({ ...prev, street: e.target.value }))}
                    className={fieldInputClass}
                    required
                  />
                </ResumeSplitField>

                <ResumeSplitField label="Núm.">
                  <input
                    type="text"
                    value={formData.number}
                    onChange={(e) => setFormData((prev) => ({ ...prev, number: e.target.value }))}
                    className={fieldInputClass}
                    required
                  />
                </ResumeSplitField>
              </ResumeSplitRow>

              <ResumeFieldRow label="Compl.">
                <input
                  type="text"
                  value={formData.complement}
                  onChange={(e) => setFormData((prev) => ({ ...prev, complement: e.target.value }))}
                  className={`placeholder:uppercase ${fieldInputClass}`}
                  placeholder="Opcional"
                />
              </ResumeFieldRow>

              <ResumeSplitRow last>
                <ResumeSplitField label="Cidade" divider>
                  <input
                    type="text"
                    value={formData.city}
                    onChange={(e) => setFormData((prev) => ({ ...prev, city: e.target.value }))}
                    className={fieldInputClass}
                    required
                  />
                </ResumeSplitField>

                <ResumeSplitField label="Estado">
                  <input
                    type="text"
                    value={formData.state}
                    onChange={(e) => setFormData((prev) => ({ ...prev, state: e.target.value }))}
                    placeholder="Ex: MG"
                    className={`placeholder:uppercase ${fieldInputClass}`}
                    required
                  />
                </ResumeSplitField>
              </ResumeSplitRow>
            </div>
          </fieldset>

          <button
            type="submit"
            disabled={loading}
            className="uppercase w-full py-3 bg-primary/10 border border-primary/30 hover:border-primary/60 hover:bg-primary/20 text-primary rounded-full font-normal text-sm tracking-wider transition-all disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {loading ? 'Finalizando...' : submitLabel}
          </button>
        </form>
      </div>
    </div>
  );
}
