import { createElement as h } from 'react';
import { DEFAULT_SEO_IMAGE } from '../utils/seoMetadata.js';
import { ptBR } from '../feedback/messages/ptBR.js';
import ShowcaseTopSection from '../pages/showcase/sections/ShowcaseTopSection.js';
import ShowcaseProfessionalsSection from '../pages/showcase/sections/ShowcaseProfessionalsSection.js';
import {
  buildShowcaseProfessionalCard, getShowcaseTopStyles, resolveInstagram, resolveFacebook,
} from '../pages/showcase/hooks/useShowcasePresentation.js';

export default function PublicBusinessPreview({ business }) {
  const isLight = business.theme === 'light';
  const styles = getShowcaseTopStyles({ isLight });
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
      instagramUrl: resolveInstagram(business.instagram), facebookUrl: resolveFacebook(business.facebook),
    },
    actions: {
      onBack: () => globalThis.history?.back(),
      sanitizeTel: (phone) => String(phone || '').replace(/[^\d+]/g, ''),
    },
  }),
  h(ShowcaseProfessionalsSection, {
    cards,
    counterSingular: ptBR.showcase.business.counter_singular[business.business_group] || '',
    counterPlural: ptBR.showcase.business.counter_plural[business.business_group] || '',
  }));
}
