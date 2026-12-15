import { VALID_BUSINESS_SLUG, DEFAULT_SEO_IMAGE } from '../../shared/lib/seo/seoMetadata.js';
import { normalizeBusinessGroup } from '../../entities/business/businessGroupResolution.js';

export const PUBLIC_BUSINESS_DATA_ID = 'comvaga-public-business';

export function mapPublicBusinessProfile(row) {
  if (!row || typeof row !== 'object') return null;
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    about: row.about,
    phone: row.phone,
    business_type: row.business_type,
    instagram: row.instagram,
    facebook: row.facebook,
    logo_path: row.logo_path,
    theme: row.theme,
    announcement: row.announcement,
    formatted_address: row.formatted_address,
    city: row.city,
    state: row.state,
    street: row.street,
    number: row.number,
    complement: row.complement,
    neighborhood: row.neighborhood,
    zip_code: row.zip_code,
    business_group: normalizeBusinessGroup(row.business_group),
    meta_title: row.meta_title,
    meta_description: row.meta_description,
    preview_today_dow: row.preview_today_dow,
    preview_rating: row.preview_rating,
    professional_ratings: row.professional_ratings,
    preview_professionals: Array.isArray(row.preview_professionals)
      ? row.preview_professionals.map((prof) => ({
          id: prof.id,
          name: prof.name,
          occupation: prof.occupation,
          years_experience: prof.years_experience,
          avatar_path: prof.avatar_path,
          status_key: prof.status_key,
          availability: Array.isArray(prof.availability)
            ? prof.availability.map((item) => ({
                day_of_week: item.day_of_week,
                is_active: item.is_active,
                start_time: item.start_time,
                end_time: item.end_time,
                break_start_time: item.break_start_time,
                break_end_time: item.break_end_time,
              }))
            : [],
          total_services: prof.total_services,
          rating: prof.rating,
        }))
      : [],
    seo_services: Array.isArray(row.seo_services)
      ? row.seo_services.map((srv) => ({ name: srv.name, is_active: srv.is_active }))
      : [],
  };
}

const TEXT_FIELDS = [
  'id', 'name', 'slug', 'about', 'phone', 'business_type', 'instagram', 'facebook',
  'logo_path', 'theme', 'announcement', 'formatted_address', 'zip_code', 'street', 'number', 'complement',
  'neighborhood', 'city', 'state', 'meta_title', 'meta_description',
];

function previewAvatarUrl(prof, supabaseUrl) {
  try {
    if (prof.avatar_path && supabaseUrl) {
      const origin = new URL(supabaseUrl);
      if (origin.protocol !== 'https:' || !origin.hostname.endsWith('.supabase.co')) return null;
      const parts = String(prof.avatar_path).replace(/^avatars\//, '').split('/');
      if (parts.some((part) => !part || part === '.' || part === '..')) return null;
      return `${origin.origin}/storage/v1/object/public/avatars/${parts.map(encodeURIComponent).join('/')}`;
    }
    const url = new URL(prof.avatar_url);
    return url.protocol === 'https:' && url.hostname.endsWith('.supabase.co')
      && !url.username && !url.password && !url.port
      && url.pathname.startsWith('/storage/v1/object/public/avatars/') ? url.href : null;
  } catch {
    return null;
  }
}

function previewRating(value) {
  const rating = value == null ? null : Number(value);
  return Number.isFinite(rating) && rating > 0 && rating <= 5 ? rating : null;
}

function previewProfessionals(value, supabaseUrl) {
  if (!Array.isArray(value)) return [];
  return value.filter((prof) => prof && typeof prof.id === 'string' && typeof prof.name === 'string'
    && ['OPEN', 'CLOSED', 'BREAK'].includes(prof.status_key)).slice(0, 3).map((prof) => ({
    id: prof.id,
    name: prof.name,
    occupation: typeof prof.occupation === 'string' ? prof.occupation : null,
    years_experience: Number.isInteger(prof.years_experience) && prof.years_experience >= 0 ? prof.years_experience : null,
    avatar_url: previewAvatarUrl(prof, supabaseUrl),
    status_key: prof.status_key,
    rating: previewRating(prof.rating),
    total_services: Number.isSafeInteger(Number(prof.total_services)) && Number(prof.total_services) >= 0 ? Number(prof.total_services) : 0,
    availability: (Array.isArray(prof.availability) ? prof.availability : [])
      .filter((item) => Number.isInteger(item?.day_of_week) && item.day_of_week >= 0 && item.day_of_week <= 6)
      .slice(0, 7).map((item) => ({
        day_of_week: item.day_of_week, is_active: item.is_active === true,
        ...Object.fromEntries(['start_time', 'end_time', 'break_start_time', 'break_end_time'].map((key) => [
          key, typeof item[key] === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(item[key]) ? item[key] : null,
        ])),
      })),
  }));
}

export function publicBusinessSnapshot(value, image = DEFAULT_SEO_IMAGE, supabaseUrl = null) {
  if (!value || typeof value !== 'object' || !VALID_BUSINESS_SLUG.test(value.slug || '')) return null;
  const group = normalizeBusinessGroup(value.business_group);
  if (value.business_group != null && !group) return null;
  const business = Object.fromEntries(TEXT_FIELDS.map((key) => [key, typeof value[key] === 'string' ? value[key] : null]));
  business.business_group = group ?? 'services';
  business.seo_image = typeof image === 'string' && /^https:\/\//.test(image) ? image : DEFAULT_SEO_IMAGE;
  business.seo_services = [...new Set((Array.isArray(value.seo_services) ? value.seo_services : [])
    .filter((item) => item?.is_active === true)
    .map((item) => typeof item.name === 'string' ? item.name.trim() : '').filter(Boolean))]
    .slice(0, 3).map((name) => ({ name, is_active: true }));
  business.preview_professionals = previewProfessionals(value.preview_professionals, supabaseUrl);
  business.preview_rating = previewRating(value.preview_rating);
  business.professional_ratings = (Array.isArray(value.professional_ratings) ? value.professional_ratings : [])
    .filter((item) => typeof item?.id === 'string' && previewRating(item.rating) != null
      && Number.isSafeInteger(Number(item.count)) && Number(item.count) > 0)
    .map((item) => ({ id: item.id, rating: previewRating(item.rating), count: Number(item.count) }));
  business.preview_today_dow = Number.isInteger(value.preview_today_dow) && value.preview_today_dow >= 0 && value.preview_today_dow <= 6
    ? value.preview_today_dow : null;
  return business;
}

export function readPublicBusinessSnapshot(doc = globalThis.document, pathname = globalThis.location?.pathname) {
  const element = doc?.getElementById(PUBLIC_BUSINESS_DATA_ID);
  if (!element || element.getAttribute('type') !== 'application/json') return null;
  try {
    const value = JSON.parse(element.textContent);
    const business = publicBusinessSnapshot(value, value?.seo_image);
    return business && pathname === `/v/${business.slug}` ? business : null;
  } catch {
    return null;
  }
}
