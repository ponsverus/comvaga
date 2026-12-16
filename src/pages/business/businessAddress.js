export function formatBusinessAddress(business) {
  const street = String(business?.street || '').trim();
  const number = String(business?.number || '').trim();
  const neighborhood = String(business?.neighborhood || '').trim();
  const city = String(business?.city || '').trim();
  const state = String(business?.state || '').trim().toUpperCase();

  return [
    street && number ? `${street}, ${number}` : street,
    neighborhood,
    state || (!neighborhood ? city : ''),
  ].filter(Boolean).join(' - ');
}
