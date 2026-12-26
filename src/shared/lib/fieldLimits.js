import { normalizeSocialProfileUrl } from './socialProfiles.js';

export const FIELD_LIMITS = Object.freeze({
  users_name: 80,
  users_username_min: 3,
  users_username_max: 30,
  professionals_name: 80,
  services_name: 100,
  services_price_max: 100000,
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

export function getBusinessFormatError({ slug, zip_code, state, instagram, facebook }) {
  if (slug !== undefined && (
    slug.length < FIELD_LIMITS.businesses_slug_min || slug.length > FIELD_LIMITS.businesses_slug_max || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)
  )) return 'signupProfessional.business_slug_invalid';

  const zip = zip_code?.trim();
  if (zip && !/^[0-9]{5}-?[0-9]{3}$/.test(zip)) return 'alerts.business_zip_invalid';

  const { state: normalizedState } = normalizeBusinessAddressFields({ state });
  if (normalizedState && !BRAZILIAN_STATES.has(normalizedState)) return 'alerts.business_state_invalid';

  if (instagram?.trim() && !normalizeSocialProfileUrl(instagram, 'instagram')) return 'alerts.business_instagram_invalid';
  if (facebook?.trim() && !normalizeSocialProfileUrl(facebook, 'facebook')) return 'alerts.business_facebook_invalid';

  return null;
}

export function hasBusinessAnnouncementControlCharacters(announcement) {
  return /\p{Cc}/u.test(announcement);
}
