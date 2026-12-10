import { IMAGE_ACCEPT } from '../../../utils/media';
import { useEffect, useId, useRef, useState } from 'react';
import TextLimitNotice from '../../../components/TextLimitNotice';
import { ChevronDown, Plus } from 'lucide-react';
import ThemeToggle from '../components/ThemeToggle';
import { FIELD_LIMITS, limitFieldText } from '../../../utils/fieldLimits';

function InfoRow({ label, children, action, last = false }) {
  return (
    <div className={`flex items-start gap-3 px-4 py-3 sm:px-6 ${last ? '' : 'border-b border-gray-800'}`}>
      <span className="w-[86px] shrink-0 py-2 text-[14px] leading-5 text-gray-500">{label}</span>
      <div className="min-w-0 flex-1">{children}</div>
      {action}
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
    <div className={`flex items-center gap-3 px-4 py-3 sm:px-6 ${divider ? 'border-r border-gray-800' : ''}`}>
      <label className="w-[62px] shrink-0 text-[14px] leading-5 text-gray-500">{label}</label>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

const inputClass = 'w-full bg-transparent px-0 py-2 text-[14px] text-white placeholder-gray-600 outline-none focus:text-white';
const editButtonClass = 'shrink-0 rounded-full bg-primary px-3 py-1 text-[12px] font-normal uppercase text-black transition-colors hover:bg-primary/90 disabled:opacity-50';
const saveButtonClass = 'shrink-0 rounded-full border border-primary/30 px-3 py-1 text-[12px] font-normal uppercase text-primary transition-colors hover:border-primary disabled:cursor-not-allowed disabled:opacity-40';
const iconButtonClass = 'inline-flex shrink-0 items-center justify-center p-1 text-gray-400 transition-colors hover:text-primary';
const maskedPrivateValue = '••••••••';
const aboutFields = [
  'about',
  'zip_code',
  'neighborhood',
  'street',
  'number',
  'complement',
  'city',
  'state',
];

function normalizedFieldValue(value) {
  return String(value ?? '');
}

export default function InfoBusinessSection({
  saveBusinessInfo,
  infoSaving,
  formInfo,
  setFormInfo,
  saveTheme,
  themeSaving,
  galleryUploading,
  uploadGallery,
  galleryItems,
  galleryHasMore,
  galleryLoadingMore,
  loadMoreGallery,
  getPublicUrl,
  deleteGalleryImage,
  deletingBusiness,
  deleteBusiness,
  navigate,
}) {
  const [aboutExpanded, setAboutExpanded] = useState(false);
  const [googleExpanded, setGoogleExpanded] = useState(false);
  const [visiblePrivateFields, setVisiblePrivateFields] = useState({
    instagram: false,
    facebook: false,
  });
  const [editingFields, setEditingFields] = useState({});
  const [fieldBaselines, setFieldBaselines] = useState({});
  const [savingBusinessField, setSavingBusinessField] = useState(null);
  const gallerySentinelRef = useRef(null);
  const noticeId = useId();
  const [clippedFields, setClippedFields] = useState({});

  const updateLimitedField = (field, text, limit) => {
    const value = limitFieldText(text, limit);
    setClippedFields((current) => ({ ...current, [field]: value !== text }));
    setFormInfo((current) => ({ ...current, [field]: value }));
  };

  useEffect(() => {
    const node = gallerySentinelRef.current;
    if (!node || !galleryHasMore || galleryLoadingMore || typeof loadMoreGallery !== 'function') return undefined;

    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) loadMoreGallery();
    }, { rootMargin: '600px 0px' });

    observer.observe(node);
    return () => observer.disconnect();
  }, [galleryHasMore, galleryLoadingMore, loadMoreGallery]);

  const getBusinessFieldValue = (field) => {
    if (field === 'google') return JSON.stringify(['meta_title', 'meta_description'].map((key) => normalizedFieldValue(formInfo[key])));
    if (field === 'about') {
      return JSON.stringify(aboutFields.map((key) => normalizedFieldValue(formInfo[key])));
    }
    return normalizedFieldValue(formInfo[field]);
  };

  const isEditing = (field) => Boolean(editingFields[field]);
  const fieldChanged = (field) => isEditing(field) && fieldBaselines[field] !== getBusinessFieldValue(field);

  const startEditing = (field) => {
    if (field === 'google') {
      setGoogleExpanded(true);
      setClippedFields((current) => ({ ...current, meta_title: false, meta_description: false }));
    }
    if (field === 'announcement') {
      setClippedFields((current) => ({ ...current, announcement: false }));
    }
    if (field === 'about') setAboutExpanded(true);
    if (field === 'instagram' || field === 'facebook') {
      setVisiblePrivateFields((current) => ({ ...current, [field]: true }));
    }
    setFieldBaselines((current) => ({ ...current, [field]: getBusinessFieldValue(field) }));
    setEditingFields((current) => ({ ...current, [field]: true }));
  };

  const stopEditing = (field) => {
    if (field === 'instagram' || field === 'facebook') {
      setVisiblePrivateFields((current) => ({ ...current, [field]: false }));
    }
    setEditingFields((current) => ({ ...current, [field]: false }));
    setFieldBaselines((current) => {
      const next = { ...current };
      delete next[field];
      return next;
    });
  };

  const saveBusinessField = async (field) => {
    if (!fieldChanged(field)) return;
    try {
      setSavingBusinessField(field);
      const saved = await Promise.resolve(saveBusinessInfo());
      if (saved !== false) stopEditing(field);
    } finally {
      setSavingBusinessField(null);
    }
  };

  const businessFieldAction = (field) => (
    isEditing(field) ? (
      <button type="button" onClick={() => saveBusinessField(field)} disabled={infoSaving || !fieldChanged(field)} className={saveButtonClass}>
        {savingBusinessField === field ? 'SALVANDO' : 'SALVAR'}
      </button>
    ) : (
      <button type="button" onClick={() => startEditing(field)} disabled={infoSaving} className={editButtonClass}>
        EDITAR
      </button>
    )
  );

  const inputStateClass = (editing) => editing ? '' : 'cursor-default text-gray-300 focus:text-gray-300';

  const addressTextInput = (field, placeholder = '', extraClass = '') => (
    <input
      value={formInfo[field] || ''}
      onChange={(e) => setFormInfo((prev) => ({ ...prev, [field]: e.target.value }))}
      readOnly={!isEditing('about')}
      className={`${inputClass} truncate ${inputStateClass(isEditing('about'))} ${extraClass}`}
      placeholder={placeholder}
    />
  );

  return (
    <div className="-m-6">
      <div className="flex items-center gap-3 border-b border-gray-800 px-4 py-3 sm:px-6">
        <span className="w-[86px] shrink-0 text-[14px] leading-5 text-gray-500">TEMA</span>
        <div className="min-w-0 flex-1">
          <ThemeToggle value={formInfo.theme} onChange={saveTheme} loading={themeSaving} />
        </div>
        <span className="shrink-0 text-[12px] uppercase text-gray-600">
          {themeSaving ? 'SALVANDO' : ''}
        </span>
      </div>

      <InfoRow label="ANÚNCIO" action={businessFieldAction('announcement')}>
        <input
          type="text"
          value={formInfo.announcement || ''}
          onChange={(e) => updateLimitedField('announcement', e.target.value.toUpperCase(), FIELD_LIMITS.businesses_announcement)}
          readOnly={!isEditing('announcement')}
          className={`${inputClass} uppercase ${inputStateClass(isEditing('announcement'))}`}
          aria-label="Anúncio da Vitrine"
          aria-describedby={isEditing('announcement') && clippedFields.announcement ? `${noticeId}-announcement` : undefined}
          placeholder={`até ${FIELD_LIMITS.businesses_announcement} caracteres`}
        />
        {isEditing('announcement') && clippedFields.announcement && (
          <TextLimitNotice id={`${noticeId}-announcement`} limit={FIELD_LIMITS.businesses_announcement} />
        )}
      </InfoRow>

      <InfoRow label="NEGÓCIO" action={businessFieldAction('name')}>
        <input
          value={formInfo.name}
          onChange={(e) => setFormInfo((prev) => ({ ...prev, name: e.target.value }))}
          readOnly={!isEditing('name')}
          className={`${inputClass} uppercase truncate pr-10 sm:pr-0 ${inputStateClass(isEditing('name'))}`}
          placeholder="NOME DO NEGÓCIO"
        />
      </InfoRow>

      <InfoRow label="TELEFONE" action={businessFieldAction('phone')}>
        <input
          value={formInfo.phone}
          onChange={(e) => setFormInfo((prev) => ({ ...prev, phone: e.target.value }))}
          readOnly={!isEditing('phone')}
          className={`${inputClass} ${inputStateClass(isEditing('phone'))}`}
          placeholder="WHATSAPP"
        />
      </InfoRow>

      <div className={`border-b border-gray-800 px-4 pt-3 sm:px-6 ${aboutExpanded ? 'pb-0' : 'pb-3'}`}>
        <div className="flex items-center justify-between gap-3">
          <span className="text-[14px] leading-5 text-gray-500">SOBRE</span>
          {aboutExpanded ? (
            businessFieldAction('about')
          ) : (
            <button
              type="button"
              onClick={() => setAboutExpanded(true)}
              className={iconButtonClass}
              aria-expanded={aboutExpanded}
              aria-label="Expandir sobre"
            >
              <ChevronDown className="h-4 w-4" />
            </button>
          )}
        </div>
        {aboutExpanded ? (
          <>
            <textarea
              value={formInfo.about}
              onChange={(e) => setFormInfo((prev) => ({ ...prev, about: e.target.value }))}
              readOnly={!isEditing('about')}
              rows={4}
              className={`mt-3 max-h-32 w-full resize-none overflow-y-auto bg-transparent py-2 pl-0 pr-6 text-[14px] font-normal leading-5 text-white outline-none [scrollbar-width:none] placeholder-gray-600 focus:text-white sm:pr-0 [&::-webkit-scrollbar]:hidden ${inputStateClass(isEditing('about'))}`}
              placeholder={`Conte sobre seu negócio, atendimento e diferenciais; até ${FIELD_LIMITS.businesses_about} caracteres.`}
            />

            <div className="-mx-4 mt-3 border-t border-gray-800 sm:-mx-6">
              <SplitRow>
                <SplitField label="CEP" divider>
                  {addressTextInput('zip_code')}
                </SplitField>
                <SplitField label="BAIRRO">
                  {addressTextInput('neighborhood')}
                </SplitField>
              </SplitRow>

              <SplitRow>
                <SplitField label="RUA" divider>
                  {addressTextInput('street')}
                </SplitField>
                <SplitField label="NÚMERO">
                  {addressTextInput('number')}
                </SplitField>
              </SplitRow>

              <div className="border-b border-gray-800 px-4 py-3 sm:px-6">
                <div className="flex items-center gap-3">
                  <label className="w-[62px] shrink-0 text-[14px] leading-5 text-gray-500">COMPL.</label>
                  <div className="min-w-0 flex-1">
                    {addressTextInput('complement', 'OPCIONAL')}
                  </div>
                </div>
              </div>

              <SplitRow last>
                <SplitField label="CIDADE" divider>
                  {addressTextInput('city')}
                </SplitField>
                <SplitField label="ESTADO">
                  <input
                    value={formInfo.state || ''}
                    onChange={(e) => setFormInfo((prev) => ({ ...prev, state: e.target.value.toUpperCase() }))}
                    readOnly={!isEditing('about')}
                    className={`${inputClass} truncate uppercase ${inputStateClass(isEditing('about'))}`}
                    maxLength={2}
                    placeholder="EX: MG"
                  />
                </SplitField>
              </SplitRow>
            </div>
          </>
        ) : null}
      </div>

      <div className="border-b border-gray-800 px-4 py-3 sm:px-6">
        <div className="flex items-center justify-between gap-3">
          <span className="text-[14px] leading-5 text-gray-500">GOOGLE</span>
          {googleExpanded ? businessFieldAction('google') : (
            <button type="button" onClick={() => setGoogleExpanded(true)} aria-expanded={googleExpanded} aria-controls="business-google-fields" aria-label="Expandir Google" className={iconButtonClass}>
              <ChevronDown className="h-4 w-4" />
            </button>
          )}
        </div>
        {googleExpanded ? (
          <div id="business-google-fields" className="mt-3">
            {[
              { key: 'meta_title', label: 'Título para o Google', limit: FIELD_LIMITS.businesses_meta_title, rows: 2, placeholder: `Escreva o título para o Google com nome do negócio, especialidade e cidade; até ${FIELD_LIMITS.businesses_meta_title} caracteres.` },
              { key: 'meta_description', label: 'Meta description', limit: FIELD_LIMITS.businesses_meta_description, rows: 4, placeholder: `Escreva a meta description para o Google sobre o negócio, trabalhos e cidade; até ${FIELD_LIMITS.businesses_meta_description} caracteres.` },
            ].map(({ key, label, limit, rows, placeholder }, index) => (
              <div key={key}>
                {index > 0 ? <div className="-mx-4 my-3 border-t border-gray-800 sm:-mx-6" /> : null}
                <label htmlFor={key} className="sr-only">{label}</label>
                <textarea
                  id={key}
                  value={formInfo[key] || ''}
                  onChange={(e) => updateLimitedField(key, e.target.value, limit)}
                  readOnly={!isEditing('google')}
                  aria-describedby={isEditing('google') && clippedFields[key] ? `${noticeId}-${key}` : undefined}
                  rows={rows}
                  className={inputClass + ' max-h-32 resize-none overflow-y-auto leading-5 ' + inputStateClass(isEditing('google'))}
                  placeholder={placeholder}
                />
                {isEditing('google') && clippedFields[key] && (
                  <TextLimitNotice id={`${noticeId}-${key}`} limit={limit} />
                )}
              </div>
            ))}
          </div>
        ) : null}
      </div>

      <InfoRow label="INSTAGRAM" action={businessFieldAction('instagram')}>
        <input
          type="text"
          value={visiblePrivateFields.instagram ? (formInfo.instagram || '') : maskedPrivateValue}
          onChange={(e) => setFormInfo((prev) => ({ ...prev, instagram: e.target.value }))}
          readOnly={!isEditing('instagram')}
          className={`${inputClass} uppercase ${inputStateClass(isEditing('instagram'))}`}
          placeholder="@BARBEARIATORRES"
        />
      </InfoRow>

      <InfoRow label="FACEBOOK" action={businessFieldAction('facebook')}>
        <input
          type="text"
          value={visiblePrivateFields.facebook ? (formInfo.facebook || '') : maskedPrivateValue}
          onChange={(e) => setFormInfo((prev) => ({ ...prev, facebook: e.target.value }))}
          readOnly={!isEditing('facebook')}
          className={`${inputClass} uppercase ${inputStateClass(isEditing('facebook'))}`}
          placeholder="BARBEARIA-TORRES"
        />
      </InfoRow>

      <div className="border-b border-gray-800 px-4 py-4 sm:px-6">
        <div className="mb-4 flex items-center justify-between gap-4">
          <span className="text-[14px] text-gray-400">GALERIA</span>
          <label>
            <input type="file" accept={IMAGE_ACCEPT} multiple className="hidden" onChange={(e) => uploadGallery(e.target.files)} disabled={galleryUploading} />
            <span className={`inline-flex cursor-pointer items-center gap-2 rounded-full border px-3 py-1 text-[12px] uppercase ${galleryUploading ? 'border-gray-800 text-gray-600' : 'border-primary/30 text-primary'}`}>
              <Plus className="h-3.5 w-3.5" />
              {galleryUploading ? 'ENVIANDO' : 'ADICIONAR'}
            </span>
          </label>
        </div>

        {galleryItems.length > 0 ? (
          <>
            <div className="columns-2 gap-px lg:columns-3">
              {galleryItems.map((item) => (
                <div key={item.id || item.path} className="relative mb-px w-full break-inside-avoid overflow-hidden rounded-custom border border-gray-800 bg-dark-200">
                  <img src={getPublicUrl('galleries', item.path)} alt="Galeria" className="h-auto w-full object-contain" loading="lazy" />
                  <button type="button" onClick={() => deleteGalleryImage(item)} className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-gray-700 bg-black/60 px-3 py-1 text-[12px] font-normal uppercase text-red-200 hover:border-red-400 sm:left-auto sm:right-2 sm:top-2 sm:translate-x-0 sm:translate-y-0">
                    EXCLUIR
                  </button>
                </div>
              ))}
            </div>

            {galleryHasMore ? (
              <div ref={gallerySentinelRef} className="flex h-12 items-center justify-center" aria-hidden="true">
                {galleryLoadingMore ? <div className="h-5 w-5 animate-spin rounded-full border-2 border-gray-800 border-t-primary" /> : null}
              </div>
            ) : null}
          </>
        ) : null}
      </div>

      <div className="flex items-center gap-3 px-4 py-4 sm:px-6">
        <button type="button" onClick={() => navigate('/criar-negocio')} className="flex-1 rounded-button border border-primary/30 py-3 text-[12px] font-normal uppercase text-primary hover:border-primary">
          CRIAR OUTRO
        </button>
        <button
          type="button"
          onClick={deleteBusiness}
          disabled={deletingBusiness}
          className="flex-1 rounded-button border border-red-500/30 py-3 text-[12px] font-normal uppercase text-red-400 disabled:opacity-50"
        >
          {deletingBusiness ? 'EXCLUINDO' : 'EXCLUIR'}
        </button>
      </div>
    </div>
  );
}
