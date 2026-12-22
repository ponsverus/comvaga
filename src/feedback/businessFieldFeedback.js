import { FIELD_LIMITS, exceedsFieldLimit } from '../shared/lib/fieldLimits.js';
import { fieldLabels } from './messages/ptBR/fieldLabels.js';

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

export function getBusinessConstraintAlert(error, phoneAlertKey = 'signupProfessional.phone_invalid') {
  if (error?.code !== '23514') return null;

  const constraint = error.constraint || error.message?.match(/check constraint "([^"]+)"/i)?.[1];
  const keys = {
    businesses_phone_format_check: phoneAlertKey,
    businesses_instagram_profile_check: 'alerts.business_instagram_invalid',
    businesses_facebook_profile_check: 'alerts.business_facebook_invalid',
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
