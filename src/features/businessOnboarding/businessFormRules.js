import { onlyTrim } from '../../shared/lib/textValues.js';
export function generateBusinessSlug(text) {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function getRequiredBusinessAddressError(address) {
  if (!onlyTrim(address.street)) return 'signupProfessional.address_street_required';
  if (!onlyTrim(address.number)) return 'signupProfessional.address_number_required';
  if (!onlyTrim(address.neighborhood)) return 'signupProfessional.address_neighborhood_required';
  if (!onlyTrim(address.city)) return 'signupProfessional.address_city_required';
  if (!onlyTrim(address.state)) return 'signupProfessional.address_state_required';
  if (!onlyTrim(address.zip_code)) return 'signupProfessional.address_zip_required';
  return null;
}
