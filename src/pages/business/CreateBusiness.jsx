import { getBusinessFormatError } from '../../shared/lib/fieldLimits';
import { getBusinessConstraintAlert, getBusinessTextLimitError } from '../../feedback/businessFieldFeedback';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { ArrowLeft } from 'lucide-react';
import { useFeedback } from '../../feedback/useFeedback';
import { normalizeBrazilPhone } from '../../shared/lib/phone';
import { sleep } from '../../shared/lib/sleep';
import { createOwnerBusiness } from '../../features/businessOnboarding/createBusinessApi.js';
import { fetchOwnerBusinessCount } from '../../entities/business/businessesApi.js';

function onlyTrim(v) {
  return String(v || '').trim();
}

function FieldRow({ label, children, last = false, alignStart = false }) {
  return (
    <div className={`flex ${alignStart ? 'items-start' : 'items-center'} gap-3 px-5 py-3 ${last ? '' : 'border-b border-gray-800'}`}>
      <label className="w-[96px] shrink-0 text-sm tracking-wide text-white-500 uppercase">{label}</label>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

function SplitRow({ children, last = false }) {
  return (
    <div className={`grid grid-cols-2 ${last ? '' : 'border-b border-gray-800'}`}>
      {children}
    </div>
  );
}

function SplitField({ label, children, divider = false }) {
  return (
    <div className={`flex items-center gap-3 px-5 py-3 ${divider ? 'border-r border-gray-800' : ''}`}>
      <label className="w-[62px] shrink-0 text-sm tracking-wide text-white-500 uppercase">{label}</label>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

const fieldInputClass = 'w-full bg-transparent px-0 py-2 text-sm text-white placeholder-gray-600 outline-none focus:text-white';

export default function CreateBusiness({ user }) {
  const navigate = useNavigate();
  const { showMessage } = useFeedback();
  const [loading, setLoading] = useState(false);
  const [ownerBusinessCount, setOwnerBusinessCount] = useState(0);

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

    async function loadOwnerBusinessCount() {
      if (!user?.id) return;

      try {
        const count = await fetchOwnerBusinessCount(user.id);
        if (active) setOwnerBusinessCount(count);
      } catch (error) {
        if (active) {
          console.warn('Houve um erro ao carregar a quantidade de negócios do proprietário:', error);
        }
      }
    }

    loadOwnerBusinessCount();
    return () => { active = false; };
  }, [user?.id]);

  const generateSlug = (text) =>
    String(text || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');

  const handleNameChange = (value) => {
    const uppercaseName = value.toUpperCase();
    setFormData(prev => ({ ...prev, businessName: uppercaseName, urlBusiness: generateSlug(uppercaseName) }));
  };

  const validateAddress = () => {
    if (!onlyTrim(formData.street)) return 'signupProfessional.address_street_required';
    if (!onlyTrim(formData.number)) return 'signupProfessional.address_number_required';
    if (!onlyTrim(formData.neighborhood)) return 'signupProfessional.address_neighborhood_required';
    if (!onlyTrim(formData.city)) return 'signupProfessional.address_city_required';
    if (!onlyTrim(formData.state)) return 'signupProfessional.address_state_required';
    if (!onlyTrim(formData.zip_code)) return 'signupProfessional.address_zip_required';
    return null;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (loading) return;

    const businessName = onlyTrim(formData.businessName);
    const slug = onlyTrim(formData.urlBusiness);
    const businessType = onlyTrim(formData.businessType);
    const rawPhone = onlyTrim(formData.phone);
    const phone = normalizeBrazilPhone(rawPhone);

    if (!businessName) { showMessage('signupProfessional.business_name_required'); return; }
    if (!businessType) { showMessage('signupProfessional.business_type_required'); return; }
    if (!rawPhone) { showMessage('signupProfessional.phone_required'); return; }
    if (phone === null) { showMessage('signupProfessional.phone_invalid'); return; }

    const localKey = validateAddress();
    if (localKey) { showMessage(localKey); return; }
    const formatError = getBusinessFormatError({ ...formData, slug });
    if (formatError) { showMessage(formatError); return; }
    const limitError = getBusinessTextLimitError({ ...formData, name: businessName, business_type: businessType });
    if (limitError) {
      showMessage('alerts.text_too_long', limitError);
      return;
    }

    setLoading(true);

    try {
      const { data, error } = await createOwnerBusiness({ businessName, slug, phone, businessType, formData });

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
        if (code === 'invalid_slug') {
          showMessage('signupProfessional.business_slug_invalid');
          return;
        }
        if (code === 'partner_cannot_create_business') {
          showMessage('signupProfessional.partner_cannot_create_business');
          return;
        }
        if (code === 'access_denied' || code === 'not_authenticated') {
          showMessage('signupProfessional.profile_not_created');
          return;
        }
        throw error;
      }

      if (!data?.business_id) throw new Error('create_owner_business payload incompleto');

      await sleep(300);
      navigate('/selecionar-negocio');
    } catch (err) {
      console.error('CreateBusiness error:', err);
      showMessage('signupProfessional.business_create_error');
    } finally {
      setLoading(false);
    }
  };

  const backTarget = ownerBusinessCount > 1 ? '/selecionar-negocio' : '/dashboard';

  return (
    <div className="min-h-screen bg-black text-white py-8 px-4 relative overflow-hidden">
      <div className="absolute inset-0 overflow-hidden pointer-events-none">
        <div className="absolute top-1/4 -left-20 w-96 h-96 bg-primary/5 rounded-full blur-[120px] animate-pulse" />
        <div className="absolute bottom-1/4 -right-20 w-96 h-96 bg-primary/5 rounded-full blur-[120px] animate-pulse animation-delay-1s" />
      </div>

      <div className="relative z-10 w-full max-w-2xl mx-auto">
        <button
          type="button"
          onClick={() => navigate(backTarget)}
          className="inline-flex items-center gap-2 text-gray-400 hover:text-primary mb-12 transition-colors group"
        >
          <ArrowLeft className="w-4 h-4 group-hover:-translate-x-1 transition-transform" />
          <span className="uppercase text-sm font-normal tracking-wider">Voltar</span>
        </button>

        <div className="flex justify-center mb-8">
          <img src="/comvaga-logo.png" alt="COMVAGA" className="h-20 w-auto object-contain" />
        </div>

        <div className="text-center mb-10">
          <h1 className="uppercase text-4xl font-normal mb-3 tracking-wide">Novo negócio</h1>
          <p className="text-gray-500 text-base font-normal">
            <span className="uppercase">Agora, preencha os dados do</span>
            <span className="uppercase block text-primary sm:inline"> Próximo negócio</span>
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-5">
          <div className="overflow-hidden rounded-custom border border-gray-800 bg-dark-100">
            <FieldRow label="Nome">
              <input
                type="text"
                value={formData.businessName}
                onChange={(e) => handleNameChange(e.target.value)}
                placeholder="Ex: Blackline"
                className={`placeholder:uppercase ${fieldInputClass} uppercase`}
                required
              />
            </FieldRow>

            <FieldRow label="Telefone">
              <input
                type="tel"
                value={formData.phone}
                onChange={(e) => setFormData(prev => ({ ...prev, phone: e.target.value }))}
                placeholder="WhatsApp"
                className={`placeholder:uppercase ${fieldInputClass}`}
                required
              />
            </FieldRow>           

            <FieldRow label="Tipo">
              <input
                type="text"
                value={formData.businessType}
                onChange={(e) => setFormData(prev => ({ ...prev, businessType: e.target.value.toUpperCase() }))}
                placeholder="Estúdio"
                className={`placeholder:uppercase ${fieldInputClass} uppercase`}
                required
              />
            </FieldRow>

            <FieldRow label="Sua URL">
              <div className="flex min-w-0 items-center gap-2">
                <span className="shrink-0 text-sm text-gray-600 uppercase">comvaga.com.br/v/</span>
                <input
                  type="text"
                  value={formData.urlBusiness}
                  onChange={(e) => setFormData(prev => ({ ...prev, urlBusiness: generateSlug(e.target.value) }))}
                  placeholder="Blackline"
                  className={`placeholder:uppercase ${fieldInputClass} uppercase`}
                  required
                  pattern="^[a-z0-9]+(?:-[a-z0-9]+)*$"
                />
              </div>
            </FieldRow>

            <SplitRow>
              <SplitField label="CEP" divider>
                <input
                  type="text"
                  value={formData.zip_code}
                  onChange={(e) => setFormData(prev => ({ ...prev, zip_code: e.target.value }))}
                  className={fieldInputClass}
                  required
                />
              </SplitField>

              <SplitField label="Bairro">
                <input
                  type="text"
                  value={formData.neighborhood}
                  onChange={(e) => setFormData(prev => ({ ...prev, neighborhood: e.target.value }))}
                  className={fieldInputClass}
                  required
                />
              </SplitField>
            </SplitRow>

            <SplitRow>
              <SplitField label="Rua" divider>
                <input
                  type="text"
                  value={formData.street}
                  onChange={(e) => setFormData(prev => ({ ...prev, street: e.target.value }))}
                  className={fieldInputClass}
                  required
                />
              </SplitField>

              <SplitField label="Número">
                <input
                  type="text"
                  value={formData.number}
                  onChange={(e) => setFormData(prev => ({ ...prev, number: e.target.value }))}
                  className={fieldInputClass}
                  required
                />
              </SplitField>
            </SplitRow>

            <FieldRow label="Compl.">
              <input
                type="text"
                value={formData.complement}
                onChange={(e) => setFormData(prev => ({ ...prev, complement: e.target.value }))}
                className={`placeholder:uppercase ${fieldInputClass}`}
                placeholder="Opcional"
              />
            </FieldRow>

            <SplitRow last>
              <SplitField label="Cidade" divider>
                <input
                  type="text"
                  value={formData.city}
                  onChange={(e) => setFormData(prev => ({ ...prev, city: e.target.value }))}
                  className={fieldInputClass}
                  required
                />
              </SplitField>

              <SplitField label="Estado">
                <input
                  type="text"
                  value={formData.state}
                  onChange={(e) => setFormData(prev => ({ ...prev, state: e.target.value }))}
                  placeholder="Ex: MG"
                  className={`placeholder:uppercase ${fieldInputClass}`}
                  required
                />
              </SplitField>
            </SplitRow>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="uppercase w-full py-3 bg-primary/10 border border-primary/30 hover:border-primary/60 hover:bg-primary/20 text-primary rounded-full font-normal text-sm tracking-wider transition-all disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {loading ? 'Criando...' : 'Criar negócio'}
          </button>
        </form>
      </div>
    </div>
  );
}
