import { normalizeSocialProfileUrl } from '../../../shared/lib/socialProfiles.js';
import { sanitizeTel } from '../../../shared/lib/phone.js';
import { createElement as h } from 'react';
import { DEFAULT_SEO_IMAGE } from '../../../shared/lib/seo/seoMetadata.js';
import { ptBR } from '../../../feedback/messages/ptBR.js';
import ShowcaseTopSection from '../sections/ShowcaseTopSection.js';
import ShowcaseProfessionalsSection from '../sections/ShowcaseProfessionalsSection.js';
import {
  buildShowcaseProfessionalCard, getShowcaseTopStyles,
} from '../hooks/useShowcasePresentation.js';

export default function PublicBusinessPreview({ business }) {
  const isLight = business.theme === 'light';
  const styles = getShowcaseTopStyles({ isLight });
  const services = (business.seo_services || []).filter((item) => item.is_active === true && item.name).slice(0, 3);
  const serviceTitle = ptBR.showcase.business.section_title[business.business_group]
    || ptBR.showcase.business.section_title.services;
  const cards = (business.preview_professionals || []).map((prof) => buildShowcaseProfessionalCard(prof, {
    todayDow: business.preview_today_dow,
    avatarUrl: prof.avatar_url,
    totalServices: prof.total_services,
    reviewSummary: prof.rating == null ? null : { average: Number(prof.rating).toFixed(1) },
  }));
  return h('div', {
    className: `min-h-screen bg-vbg text-vtext${isLight ? ' showcase-light' : ''}`,
    'data-public-business-preview': business.slug,
  },
  h(ShowcaseTopSection, {
    header: {
      backClass: styles.headerBack, reviewButton: styles.reviewButton, favoriteButton: styles.favoriteButton,
      heroBg: styles.heroBg, loading: true,
    },
    business: {
      business: business,
      logoUrl: business.seo_image !== DEFAULT_SEO_IMAGE ? business.seo_image : null,
      averageRating: Number(business.preview_rating || 0).toFixed(1),
      mediaColor: styles.mediaColor, addrClass: styles.addrClass, telClass: styles.telClass,
      socialIconCl: styles.socialIconCl,
      instagramUrl: normalizeSocialProfileUrl(business.instagram, 'instagram'), facebookUrl: normalizeSocialProfileUrl(business.facebook, 'facebook'),
    },
    actions: {
      onBack: () => globalThis.history?.back(),
      sanitizeTel,
    },
  }),
  h(ShowcaseProfessionalsSection, {
    cards,
    counterSingular: ptBR.showcase.business.counter_singular[business.business_group] || '',
    counterPlural: ptBR.showcase.business.counter_plural[business.business_group] || '',
  }),
  services.length > 0 && h('section', { className: 'py-12 px-4 sm:px-6 lg:px-8 bg-vcard2' },
    h('div', { className: 'max-w-7xl mx-auto' },
      h('h2', { className: 'text-2xl sm:text-3xl font-normal mb-6' }, serviceTitle),
      h('ul', { className: 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4' },
        services.map((service, index) => h('li', {
          key: `${index}:${service.name}`,
          className: 'bg-vcard border border-vborder rounded-custom p-5 text-sm font-normal text-vtext',
        }, service.name)),
      ),
    ),
  ));
}
