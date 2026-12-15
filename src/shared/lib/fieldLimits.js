import { fieldLabels } from '../../feedback/messages/ptBR/fieldLabels.js';

export const FIELD_LIMITS = Object.freeze({
  users_name: 80,
  professionals_name: 80,
  services_name: 100,
  professionals_occupation: 80,
  businesses_name: 100,
  businesses_business_type: 80,
  businesses_street: 100,
  businesses_complement: 100,
  businesses_neighborhood: 100,
  businesses_city: 100,
  businesses_about: 150,
  businesses_announcement: 30,
  businesses_meta_title: 50,
  businesses_meta_description: 130,
  reviews_comment: 1000,
  app_reviews_comment: 1000,
  businesses_number: 20,
  businesses_instagram: 500,
  businesses_facebook: 500,
  businesses_slug_min: 3,
  businesses_slug_max: 80,
});

export function exceedsFieldLimit(value, limit) {
  return Array.from(value ?? '').length > limit;
}

export function limitFieldText(value, limit) {
  return Array.from(value).slice(0, limit).join('');
}

const BUSINESS_TEXT_FIELDS = [
  ['name', fieldLabels.business.name, FIELD_LIMITS.businesses_name],
  ['business_type', fieldLabels.business.business_type, FIELD_LIMITS.businesses_business_type],
  ['street', fieldLabels.business.street, FIELD_LIMITS.businesses_street],
  ['complement', fieldLabels.business.complement, FIELD_LIMITS.businesses_complement],
  ['neighborhood', fieldLabels.business.neighborhood, FIELD_LIMITS.businesses_neighborhood],
  ['city', fieldLabels.business.city, FIELD_LIMITS.businesses_city],
  ['number', fieldLabels.business.number, FIELD_LIMITS.businesses_number],
  ['instagram', fieldLabels.business.instagram, FIELD_LIMITS.businesses_instagram],
  ['facebook', fieldLabels.business.facebook, FIELD_LIMITS.businesses_facebook],
];

export function getBusinessTextLimitError(values) {
  for (const [key, field, limit] of BUSINESS_TEXT_FIELDS) {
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
    slug.length < FIELD_LIMITS.businesses_slug_min || slug.length > FIELD_LIMITS.businesses_slug_max || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)
  )) return 'signupProfessional.business_slug_invalid';

  const zip = zip_code?.trim();
  if (zip && !/^[0-9]{5}-?[0-9]{3}$/.test(zip)) return 'alerts.business_zip_invalid';

  const { state: normalizedState } = normalizeBusinessAddressFields({ state });
  if (normalizedState && !BRAZILIAN_STATES.has(normalizedState)) return 'alerts.business_state_invalid';

  return null;
}

export function hasBusinessAnnouncementControlCharacters(announcement) {
  return /\p{Cc}/u.test(announcement);
}

export function getBusinessConstraintAlert(error, phoneAlertKey = 'signupProfessional.phone_invalid') {
  if (error?.code !== '23514') return null;

  const constraint = error.constraint || error.message?.match(/check constraint "([^"]+)"/i)?.[1];
  const keys = {
    businesses_phone_format_check: phoneAlertKey,
    businesses_zip_code_format_check: 'alerts.business_zip_invalid',
    businesses_state_code_check: 'alerts.business_state_invalid',
    businesses_slug_length_check: 'signupProfessional.business_slug_invalid',
    businesses_slug_format_check: 'signupProfessional.business_slug_invalid',
    businesses_about_length_check: 'dashboard.business_description_too_long',
    businesses_announcement_length_check: 'alerts.business_announcement_invalid',
    businesses_meta_title_length: 'dashboard.business_seo_too_long',
    businesses_meta_description_length: 'dashboard.business_seo_too_long',
  };
  if (Object.hasOwn(keys, constraint)) return { key: keys[constraint] };

  const match = BUSINESS_TEXT_FIELDS.find(([column]) => constraint === `businesses_${column}_max_length`);
  if (!match) return null;
  const [, field, limit] = match;
  return { key: 'alerts.text_too_long', params: { field, limit } };
}
