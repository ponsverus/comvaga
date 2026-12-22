import { normalizeSocialProfileUrl } from '../../shared/lib/socialProfiles.js';
import { PUBLIC_ORIGIN, VALID_BUSINESS_SLUG, DEFAULT_SEO_IMAGE } from '../../shared/lib/seo/seoMetadata.js';
import { applyStructuredData } from '../../shared/lib/seo/structuredData.js';

export const BUSINESS_SCHEMA_ID = 'comvaga-business-schema';

function formatBrazilianPostalCode(value) {
  const raw = String(value ?? '').trim();
  if (!/^\d{5}-?\d{3}$/.test(raw)) return null;
  const digits = raw.replace('-', '');
  return `${digits.slice(0, 5)}-${digits.slice(5)}`;
}

export function buildBusinessStructuredData(business, image = DEFAULT_SEO_IMAGE) {
  const name = String(business?.name || '').trim();
  if (!name || !VALID_BUSINESS_SLUG.test(business?.slug || '')) return null;
  const url = `${PUBLIC_ORIGIN}/v/${business.slug}`;
  const street = String(business.street || '').trim();
  const city = String(business.city || '').trim();
  const hasAddress = Boolean(street && city && business.formatted_address?.trim());
  const entity = {
    '@type': hasAddress ? 'LocalBusiness' : 'Organization',
    '@id': `${url}#business`, name, url,
  };
  if (business.about?.trim()) entity.description = business.about.trim();
  if (business.phone?.trim()) entity.telephone = business.phone.trim();
  const profiles = [normalizeSocialProfileUrl(business.instagram, 'instagram'), normalizeSocialProfileUrl(business.facebook, 'facebook')]
    .filter(Boolean);
  if (profiles.length) entity.sameAs = profiles;
  if (image !== DEFAULT_SEO_IMAGE && /^https:\/\//.test(image)) entity.image = image;
  if (hasAddress) {
    entity.address = {
      '@type': 'PostalAddress',
      streetAddress: [street, business.number, business.complement]
        .filter((part) => typeof part === 'string' && part.trim()).map((part) => part.trim()).join(', '),
      addressLocality: city,
      addressCountry: 'BR',
    };
    if (business.state?.trim()) entity.address.addressRegion = business.state.trim();
    const postalCode = formatBrazilianPostalCode(business.zip_code);
    if (postalCode) entity.address.postalCode = postalCode;
  }
  return { '@context': 'https://schema.org', '@type': 'WebPage', '@id': `${url}#webpage`, url, name, mainEntity: entity };
}

export function applyBusinessStructuredData(business, image, doc = globalThis.document) {
  const data = buildBusinessStructuredData(business, image);
  if (!data) return () => {};
  return applyStructuredData(BUSINESS_SCHEMA_ID, data, doc);
}
