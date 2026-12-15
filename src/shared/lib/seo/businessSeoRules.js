import { FIELD_LIMITS } from '../fieldLimits.js';

const { businesses_meta_title: SEO_TITLE_LIMIT, businesses_meta_description: SEO_DESCRIPTION_LIMIT } = FIELD_LIMITS;

export function normalizeSeoText(value) {
  return String(value ?? '').replace(/\s+/gu, ' ').trim();
}

function shorten(value, limit) {
  const chars = Array.from(value);
  if (chars.length <= limit) return value;
  const prefix = chars.slice(0, limit - 3).join('');
  const boundary = prefix.lastIndexOf(' ');
  return `${(boundary > 0 ? prefix.slice(0, boundary) : prefix).trimEnd()}...`;
}

function comparisonText(value) {
  return normalizeSeoText(value).normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('pt-BR');
}

export function buildBusinessSeo(business, serviceRows = []) {
  serviceRows = Array.isArray(business?.seo_services) ? business.seo_services : serviceRows;
  const name = normalizeSeoText(business?.name);
  const type = normalizeSeoText(business?.business_type).toLocaleLowerCase('pt-BR');
  const city = normalizeSeoText(business?.city);
  const includesType = type && ` ${comparisonText(name)} `.includes(` ${comparisonText(type)} `);
  const category = includesType ? '' : type;
  const location = category && city ? `${category} em ${city}` : category || city;
  let automaticTitle = [name || 'Comvaga', location].filter(Boolean).join(' | ');
  if (Array.from(automaticTitle).length > SEO_TITLE_LIMIT) {
    automaticTitle = [name || 'Comvaga', category].filter(Boolean).join(' | ');
  }
  if (Array.from(automaticTitle).length > SEO_TITLE_LIMIT) automaticTitle = name || 'Comvaga';
  if (Array.from(`${automaticTitle} | Comvaga`).length <= SEO_TITLE_LIMIT && name) automaticTitle += ' | Comvaga';
  const services = [...new Set(serviceRows.filter((item) => item?.is_active === true).map((item) => normalizeSeoText(item.name)).filter(Boolean))].slice(0, 3);
  let automaticDescription = name
    ? `Agende online com ${name}${location ? ` (${location})` : ''} pela Comvaga.`
    : 'Agende online pela Comvaga.';
  if (name && services.length) {
    const prefix = [name, location].filter(Boolean).join(' | ');
    const serviceDescription = `${prefix}. Oferece: ${services.join(', ')}. Agende online.`;
    if (Array.from(serviceDescription).length <= SEO_DESCRIPTION_LIMIT) automaticDescription = serviceDescription;
  }
  return {
    title: shorten(normalizeSeoText(business?.meta_title) || automaticTitle, SEO_TITLE_LIMIT),
    description: shorten(normalizeSeoText(business?.meta_description) || normalizeSeoText(business?.about) || automaticDescription, SEO_DESCRIPTION_LIMIT),
  };
}
