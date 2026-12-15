import { FIELD_LIMITS, exceedsFieldLimit, getBusinessConstraintAlert, getBusinessFormatError, getBusinessTextLimitError } from '../../shared/lib/fieldLimits';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { ArrowLeft } from 'lucide-react';
import { setBusinessPlan } from '../../entities/business/businessesApi';
import { completeOwnerBusinessOnboarding, fetchOwnerResumeData } from '../../features/businessOnboarding/createBusinessApi';
import { useFeedback } from '../../feedback/useFeedback';
import { ptBR } from '../../feedback/messages/ptBR';
import { ProfessionalIcon } from '../../shared/ui/icons';
import { DEFAULT_PLAN_CODE, clearSelectedPlanIntent, getSelectedPlanIntent, normalizePlanCode } from '../../shared/lib/plans';
import { formatPhoneForDisplay, normalizeBrazilPhone } from '../../shared/lib/phone';
import { fetchUserAccessProfile } from '../../shared/lib/auth/profileAccess';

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
  const navigate = useNavigate();
  const { showMessage, showSectionFailure } = useFeedback();
  const accessScopeRef = useRef(null);
  const [savedBusiness, setSavedBusiness] = useState(null);
  const awaitingAccess = savedBusiness?.userId === user?.id && Boolean(savedBusiness);

  const [loading, setLoading] = useState(false);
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
        const formatted_address = businessLocationFields(initialContext?.business);

        setProfileName(onlyTrim(userData?.name || user?.user_metadata?.name || ''));
        setResumeContexts(contexts);
        setSelectedBusinessId(initialContext?.business?.id || '');
        setFormData({
          businessName: onlyTrim(initialContext?.business?.name),
          urlBusiness: onlyTrim(initialContext?.business?.slug),
          businessType: onlyTrim(initialContext?.business?.business_type),
          phone: formatPhoneForDisplay(initialContext?.business?.phone),
          zip_code: formatted_address.zip_code,
          street: formatted_address.street,
          number: formatted_address.number,
          complement: formatted_address.complement,
          neighborhood: formatted_address.neighborhood,
          city: formatted_address.city,
          state: formatted_address.state,
        });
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

  useEffect(() => {
    accessScopeRef.current = { reading: false };
    return () => { accessScopeRef.current = null; };
  }, [user?.id]);

  const selectBusiness = (businessId) => {
    setSelectedBusinessId(businessId);
    const selectedContext = resumeContexts.find((item) => item.business.id === businessId);
    if (!selectedContext) return;
    const formatted_address = businessLocationFields(selectedContext.business);
    setFormData({
      businessName: onlyTrim(selectedContext.business?.name),
      urlBusiness: onlyTrim(selectedContext.business?.slug),
      businessType: onlyTrim(selectedContext.business?.business_type),
      phone: formatPhoneForDisplay(selectedContext.business?.phone),
      zip_code: formatted_address.zip_code,
      street: formatted_address.street,
      number: formatted_address.number,
      complement: formatted_address.complement,
      neighborhood: formatted_address.neighborhood,
      city: formatted_address.city,
      state: formatted_address.state,
    });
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

  const validateCompleteAddress = () => {
    if (!onlyTrim(formData.street)) return 'signupProfessional.address_street_required';
    if (!onlyTrim(formData.number)) return 'signupProfessional.address_number_required';
    if (!onlyTrim(formData.neighborhood)) return 'signupProfessional.address_neighborhood_required';
    if (!onlyTrim(formData.city)) return 'signupProfessional.address_city_required';
    if (!onlyTrim(formData.state)) return 'signupProfessional.address_state_required';
    if (!onlyTrim(formData.zip_code)) return 'signupProfessional.address_zip_required';
    return null;
  };

  const loadSavedAccess = async (businessId, isCurrent) => {
    let profile;
    try {
      profile = await fetchUserAccessProfile();
    } catch (error) {
      if (isCurrent()) console.warn('Access profile refresh failed:', error);
      return false;
    }
    if (!isCurrent()) return null;
    if (!profile) return false;
    onLogin(user, profile.type, profile.onboardingStatus, profile.accessState, profile.professionalRole);
    navigate('/dashboard', { state: { businessId } });
    return true;
  };

  const continueToDashboard = async (businessId, scope) => {
    const isCurrent = () => accessScopeRef.current === scope;
    if (!isCurrent()) return;
    if (await loadSavedAccess(businessId, isCurrent) !== false || !isCurrent()) return;

    setSavedBusiness({ userId: user.id, id: businessId });
    showSectionFailure(ptBR.signupProfessional.access_refresh_failed, {
      retry: {
        isCurrent,
        failure: () => ptBR.alerts.section_refresh_failed,
        run: async () => {
          if (!isCurrent() || scope.reading) return null;
          scope.reading = true;
          setLoading(true);
          try {
            return await loadSavedAccess(businessId, isCurrent);
          } finally {
            scope.reading = false;
            if (isCurrent()) setLoading(false);
          }
        },
      },
    });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    const scope = accessScopeRef.current;
    if (loading || !scope || scope.reading) return;
    scope.reading = true;
    setLoading(true);

    try {
      if (awaitingAccess) {
        await continueToDashboard(savedBusiness.id, scope);
        return;
      }
      const name = onlyTrim(profileName || user?.user_metadata?.name);
      const businessId = String(selectedBusinessId || '').trim();
      const businessName = onlyTrim(formData.businessName);
      const slug = onlyTrim(formData.urlBusiness);
      const businessType = onlyTrim(formData.businessType);
      const rawPhone = onlyTrim(formData.phone);
      const phone = normalizeBrazilPhone(rawPhone);
      const isWaitingRoom = !resumeContexts.length;

      if (!name) { showMessage('signupProfessional.name_required'); return; }
      if (exceedsFieldLimit(name, FIELD_LIMITS.users_name)) {
        showMessage('alerts.text_too_long', { field: ptBR.fieldLabels.name, limit: FIELD_LIMITS.users_name });
        return;
      }
      if (!rawPhone) { showMessage('signupProfessional.phone_required'); return; }
      if (phone === null) { showMessage('signupProfessional.phone_invalid'); return; }
      if (!businessName) { showMessage('signupProfessional.business_name_required'); return; }
      if (!businessType) { showMessage('signupProfessional.business_type_required'); return; }

      const localKey = validateCompleteAddress();
      if (localKey) { showMessage(localKey); return; }
      const formatError = getBusinessFormatError({ ...formData, slug });
      if (formatError) { showMessage(formatError); return; }
      const limitError = getBusinessTextLimitError({ ...formData, name: businessName, business_type: businessType });
      if (limitError) {
        showMessage('alerts.text_too_long', limitError);
        return;
      }

      const { data, error } = await completeOwnerBusinessOnboarding({
        businessId: isWaitingRoom ? null : businessId,
        name,
        businessName,
        slug,
        phone,
        businessType,
        formatted_address: formData,
      });

      if (accessScopeRef.current !== scope) return;
      if (error) {
        const constraintAlert = getBusinessConstraintAlert(error);
        if (constraintAlert) {
          showMessage(constraintAlert.key, constraintAlert.params);
          return;
        }
        const code = String(error.message || '').split(':')[0].trim();

        if (code === 'slug_unavailable') {
          showMessage('signupProfessional.business_slug_taken');
          return;
        }
        if (code === 'partner_cannot_create_business') {
          showMessage('signupProfessional.partner_cannot_create_business');
          return;
        }
        if (code === 'owner_account_required' || code === 'active_client_profile_exists') {
          showMessage('signupProfessional.owner_account_ineligible');
          return;
        }
        if (code === 'user_not_found' || code === 'business_not_found') {
          showMessage('signupProfessional.profile_not_created');
          return;
        }
        if (code === 'invalid_slug') {
          showMessage('signupProfessional.business_slug_invalid');
          return;
        }
        console.error('complete_owner_business_onboarding error:', error);
        showMessage('signupProfessional.business_create_error');
        return;
      }

      if (!data?.business_id) {
        console.error('complete_owner_business_onboarding incomplete payload:', data);
        showMessage('signupProfessional.business_create_error');
        return;
      }

      const selectedPlanCode = normalizePlanCode(user?.user_metadata?.selected_plan)
        || getSelectedPlanIntent()
        || DEFAULT_PLAN_CODE;
      try {
        await setBusinessPlan(data.business_id, selectedPlanCode, 'resume-set-plan');
        if (accessScopeRef.current === scope) clearSelectedPlanIntent();
      } catch (planError) {
        console.warn('set_business_plan error:', planError);
        if (accessScopeRef.current === scope) showMessage('signupProfessional.plan_selection_failed');
      }

      await continueToDashboard(data.business_id, scope);
    } catch (err) {
      if (accessScopeRef.current !== scope) return;
      console.error('SignupProfessionalResume error:', err);
      showMessage('signupProfessional.resume_error');
    } finally {
      scope.reading = false;
      if (accessScopeRef.current === scope) setLoading(false);
    }
  };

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
