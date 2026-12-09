export const FIELD_LIMITS = Object.freeze({
  personName: 80,
  serviceName: 100,
  occupation: 80,
  businessName: 100,
  businessType: 80,
  street: 100,
  complement: 100,
  neighborhood: 100,
  city: 100,
  businessAbout: 150,
  businessAnnouncement: 30,
  seoTitle: 50,
  seoDescription: 130,
  reviewComment: 1000,
  addressNumber: 20,
  socialProfile: 500,
  slugMin: 3,
  slugMax: 80,
});

export function exceedsFieldLimit(value, limit) {
  return Array.from(value ?? '').length > limit;
}

export function limitFieldText(value, limit) {
  return Array.from(value).slice(0, limit).join('');
}

export function getBusinessTextLimitError(values) {
  const fields = [
    ['name', 'Nome do negócio', FIELD_LIMITS.businessName],
    ['business_type', 'Tipo de negócio', FIELD_LIMITS.businessType],
    ['street', 'Rua', FIELD_LIMITS.street],
    ['complement', 'Complemento', FIELD_LIMITS.complement],
    ['neighborhood', 'Bairro', FIELD_LIMITS.neighborhood],
    ['city', 'Cidade', FIELD_LIMITS.city],
    ['number', 'Número do endereço', FIELD_LIMITS.addressNumber],
    ['instagram', 'Instagram', FIELD_LIMITS.socialProfile],
    ['facebook', 'Facebook', FIELD_LIMITS.socialProfile],
  ];

  for (const [key, field, limit] of fields) {
    if (exceedsFieldLimit(values[key]?.trim(), limit)) return { field, limit };
  }

  return null;
}

const BRAZILIAN_STATES = new Set([
  'AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA',
  'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO',
]);

export function normalizeBusinessAddressFields({ zip_code, state }) {
  return {
    zip_code: zip_code?.trim().replace('-', '') || null,
    state: state?.trim().toUpperCase() || null,
  };
}

export function getBusinessFormatError({ slug, zip_code, state }) {
  if (slug !== undefined && (
    slug.length < FIELD_LIMITS.slugMin || slug.length > FIELD_LIMITS.slugMax || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)
  )) return 'signupProfessional.business_slug_invalid';

  const zip = zip_code?.trim();
  if (zip && !/^[0-9]{5}-?[0-9]{3}$/.test(zip)) return 'alerts.business_zip_invalid';

  const { state: normalizedState } = normalizeBusinessAddressFields({ state });
  if (normalizedState && !BRAZILIAN_STATES.has(normalizedState)) return 'alerts.business_state_invalid';

  return null;
}
