import { useMemo } from 'react';
import {
  getProfessionalStatusDotClass,
  getProfessionalStatusLabel,
  resolveProfessionalStatusKey,
} from '../../../utils/professionalStatus.js';


export function buildShowcaseProfessionalCard(prof, { todayDow, avatarUrl, totalServices, reviewSummary }) {
  const availability = Array.isArray(prof?.availability) ? prof.availability : [];
  const todayAvailability = todayDow == null ? null : availability.find((h) => Number(h?.day_of_week) === Number(todayDow));
  const selectedAvailability = todayAvailability?.is_active !== false && todayAvailability?.start_time && todayAvailability?.end_time
    ? todayAvailability : availability.find((h) => h?.is_active !== false) || {};
  const statusKey = resolveProfessionalStatusKey(prof);
  return {
    ...prof,
    avatarUrl,
    status: { label: getProfessionalStatusLabel(statusKey), color: getProfessionalStatusDotClass(statusKey) },
    reviewSummary,
    occupationLabel: String(prof?.occupation ?? '').trim(),
    breakPeriod: { start: selectedAvailability.break_start_time || null, end: selectedAvailability.break_end_time || null },
    startTime: String(selectedAvailability.start_time || '08:00').slice(0, 5),
    endTime: String(selectedAvailability.end_time || '18:00').slice(0, 5),
    todayDow,
    totalServices,
  };
}

export function resolveInstagram(instaRaw) {
  const raw = String(instaRaw || '').trim();
  if (!raw) return null;
  if (raw.startsWith('http://') || raw.startsWith('https://')) return raw;
  const handle = raw.replace(/^@/, '').replace(/\s+/g, '');
  return handle ? `https://instagram.com/${handle}` : null;
}

export function resolveFacebook(fbRaw) {
  const raw = String(fbRaw || '').trim();
  if (!raw) return null;
  if (raw.startsWith('http://') || raw.startsWith('https://')) return raw;
  const handle = raw.replace(/^@/, '').replace(/\s+/g, '');
  return handle ? `https://facebook.com/${handle}` : null;
}

export function getShowcaseTopStyles({ isLight, isProfessional = false, isFavorite = false }) {
  return {
    headerBack: isLight ? 'text-vsub hover:text-vtext' : 'text-vsub hover:text-primary',
    reviewButton: isProfessional
      ? 'text-vmuted cursor-not-allowed'
      : isLight
        ? 'text-vsub hover:text-vtext'
        : 'text-vsub hover:text-primary',
    favoriteButton: isProfessional
      ? 'text-vmuted cursor-not-allowed'
      : isFavorite
        ? (isLight ? 'text-red-500' : 'text-red-400')
        : (isLight ? 'text-vsub hover:text-red-500' : 'text-vsub hover:text-red-400'),
    socialIconCl: isLight ? 'border-vborder bg-vcard text-vsub hover:bg-vcard2 hover:border-vprimary/40 hover:text-vtext' : 'border-white/20 bg-white/7 text-white/80 hover:bg-white/15 hover:border-white/35',
    heroBg: isLight ? 'bg-[linear-gradient(135deg,var(--vcard)_0%,var(--vbg)_48%,var(--vcard2)_100%)]' : 'bg-gradient-to-br from-primary/20 via-vbg to-yellow-600/20',
    telClass: isLight ? 'text-vtext hover:text-vsub' : 'text-primary hover:text-yellow-500',
    addrClass: 'text-vsub',
    mediaColor: isLight ? 'text-vtext' : 'text-primary',
  };
}

export function useShowcasePresentation({
  business,
  professionals,
  services,
  servicePagesByProfessional = {},
  reviews,
  galleryItems,
  isProfessional,
  isFavorite,
  reviewRating,
  serverNow,
  getPublicUrl,
  getEffectiveServicePrice,
  getDowFromDateSP,
  resolveInstagram,
  resolveFacebook,
}) {
  const logoUrl = useMemo(() => getPublicUrl('logos', business?.logo_path), [getPublicUrl, business?.logo_path]);
  const instagramUrl = useMemo(() => resolveInstagram(business?.instagram), [business?.instagram, resolveInstagram]);
  const facebookUrl = useMemo(() => resolveFacebook(business?.facebook), [business?.facebook, resolveFacebook]);

  const servicesByProfessional = useMemo(() => {
    const map = new Map();
    for (const p of professionals) map.set(p.id, []);
    for (const s of services) {
      if (!map.has(s.professional_id)) map.set(s.professional_id, []);
      map.get(s.professional_id).push(s);
    }
    return map;
  }, [professionals, services]);

  const reviewsByProfessional = useMemo(() => {
    const averages = new Map();
    for (const item of business?.professional_ratings || []) {
      averages.set(item.id, { average: Number(item.rating).toFixed(1), count: Number(item.count) });
    }
    return averages;
  }, [business?.professional_ratings]);

  const reviewsView = useMemo(() => (
    reviews.map((dep) => ({
      ...dep,
      avatarClientUrl: getPublicUrl('avatars', dep.users?.avatar_path),
    }))
  ), [reviews, getPublicUrl]);

  const professionalsView = useMemo(() => (
    professionals.map((prof) => {
      const todayDow = serverNow.date ? getDowFromDateSP(serverNow.date) : null;
      const totalServices = (servicesByProfessional.get(prof.id) || []).length;
      const totalPaginatedServices = servicePagesByProfessional?.[prof.id]?.totalCount;
      return buildShowcaseProfessionalCard(prof, {
        todayDow: todayDow,
        avatarUrl: getPublicUrl('avatars', prof.avatar_path),
        reviewSummary: reviewsByProfessional.get(prof.id),
        totalServices: Number.isFinite(Number(totalPaginatedServices)) ? Number(totalPaginatedServices) : totalServices,
      });
    })
  ), [reviewsByProfessional, servicePagesByProfessional, servicesByProfessional, getPublicUrl, getDowFromDateSP, professionals, serverNow.date]);

  const serviceCards = useMemo(() => (
    professionals.map((prof) => {
      const pageState = servicePagesByProfessional?.[prof.id] || { pages: {}, totalCount: 0, loadingPage: null, version: 0 };
      const pages = Object.fromEntries(Object.entries(pageState.pages || {}).map(([page, rows]) => [
        page,
        (rows || []).map((service) => ({ ...service, effective_price: getEffectiveServicePrice(service) })),
      ]));
      const lista = (servicesByProfessional.get(prof.id) || []).map((service) => ({ ...service, effective_price: getEffectiveServicePrice(service) }));
      return {
        id: prof.id,
        name: prof.name,
        professional: prof,
        lista,
        pages,
        totalServices: Number(pageState.totalCount || 0),
        loadingPage: pageState.loadingPage,
        version: pageState.version || 0,
      };
    })
  ), [servicePagesByProfessional, servicesByProfessional, getEffectiveServicePrice, professionals]);

  const galleryView = useMemo(() => (
    galleryItems
      .map((item) => ({ ...item, url: getPublicUrl('galleries', item.path) }))
      .filter((item) => item.url)
  ), [galleryItems, getPublicUrl]);

  const averageRating = Number(business?.preview_rating || 0).toFixed(1);
  const activeTheme = business?.theme || 'dark';
  const isLight = activeTheme === 'light';

  const styles = {
    ...getShowcaseTopStyles({ isLight, isProfessional, isFavorite }),
    reviewButton: isLight ? (isProfessional ? 'bg-vcard2 border-vborder2 text-vmuted cursor-not-allowed' : 'bg-vcard2 hover:bg-vcard border-vborder text-vtext') : (isProfessional ? 'bg-vcard border-vborder2 text-vmuted cursor-not-allowed' : 'bg-primary/20 hover:bg-primary/30 border-primary/50 text-primary'),
    depoModalBg: isLight ? 'bg-vcard border-vborder' : 'bg-dark-100 border-gray-800',
    depoModalTitle: isLight ? 'text-vtext' : 'text-white',
    depoModalClose: isLight ? 'text-vmuted hover:text-vtext' : 'text-gray-400 hover:text-white',
    depoModalLabel: isLight ? 'text-vsub' : 'text-gray-300',
    depoProfItem: (sel) => sel ? (isLight ? 'bg-vprimary border-vprimary text-vprimary-text' : 'bg-primary/20 border-primary/50 text-primary') : (isLight ? 'bg-vcard2 border-vborder text-vsub hover:border-vprimary hover:text-vtext' : 'bg-dark-200 border-gray-800 text-gray-400 hover:border-primary/30'),
    depoNotaBtn: (n) => reviewRating >= n ? (isLight ? 'bg-vprimary border-vprimary text-vprimary-text' : 'bg-primary/20 border-primary/50 text-primary') : (isLight ? 'bg-vcard2 border-vborder text-vmuted' : 'bg-dark-200 border-gray-800 text-gray-500'),
    depoTextarea: isLight ? 'bg-vcard border-vborder text-vtext placeholder-vmuted focus:border-vprimary' : 'bg-dark-200 border-gray-800 text-white placeholder-gray-500 focus:border-primary',
    depoSendBtn: isLight ? 'bg-vprimary text-vprimary-text hover:opacity-90' : 'bg-gradient-to-r from-primary to-yellow-600 text-black',
    depoHintCl: isLight ? 'text-vmuted' : 'text-gray-500',
    confirmationBg: isLight ? 'bg-vcard border-vborder' : 'bg-dark-100 border-gray-800',
    confirmationTitle: isLight ? 'text-vtext' : 'text-white',
    confirmationSubtitle: isLight ? 'text-vsub' : 'text-gray-500',
    confirmationTime: isLight ? 'text-vtext font-bold' : 'text-primary',
    confirmationDate: isLight ? 'text-vsub' : 'text-gray-400',
    confirmationActionButton: isLight ? 'bg-vprimary text-vprimary-text hover:opacity-90' : 'bg-gradient-to-r from-primary to-yellow-600 text-black',
  };

  return {
    logoUrl,
    instagramUrl,
    facebookUrl,
    reviewsView,
    professionalsView,
    serviceCards,
    galleryView,
    averageRating,
    activeTheme,
    isLight,
    styles,
  };
}
