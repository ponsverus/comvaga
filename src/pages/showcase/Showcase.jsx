import { formatDateBR } from '../../shared/lib/date/formatDateBR';
import { FIELD_LIMITS } from '../../shared/lib/fieldLimits.js';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle } from 'lucide-react';
import { useLocation, useNavigate, useParams } from 'react-router';
import NotFound from '../../shared/ui/NotFound';
import BookingCalendar from './booking/BookingCalendar';
import AppFooter from '../../shared/ui/AppFooter';
import { ptBR } from '../../feedback/messages/ptBR';
import { useBusinessGroup } from '../../entities/business/useBusinessGroup';
import { getPublicUrl } from './api/showcaseApi';
import { isRateLimitError } from '../../shared/lib/errors/errorUtils';
import { NOW_RPC_SEQUENCE } from '../../shared/lib/date/officialClock';
import { useShowcaseBootstrap } from './hooks/useShowcaseBootstrap';
import { useShowcaseBooking } from './hooks/useShowcaseBooking';
import { useShowcaseInteractions } from './hooks/useShowcaseInteractions';
import { useShowcasePresentation, resolveInstagram, resolveFacebook } from './hooks/useShowcasePresentation';
import BookingConfirmedModal from './components/BookingConfirmedModal';
import PublicReviewsSection from '../../features/reviews/PublicReviewsSection';
import ShowcaseServicesSection from './sections/ShowcaseServicesSection';
import ShowcaseGallerySection from './sections/ShowcaseGallerySection';
import ShowcaseProfessionalsSection from './sections/ShowcaseProfessionalsSection.js';
import ShowcaseTopSection from './sections/ShowcaseTopSection.js';
import { applyMetadata, applyBusinessMetadataWithImage, buildBusinessMetadata, businessLogoUrl } from '../../shared/lib/seo/seoMetadata.js';
import { applyBusinessStructuredData } from './businessSeo.js';
import PublicBusinessPreview from './components/PublicBusinessPreview.js';
import BusinessGroupNotice from '../../feedback/ui/BusinessGroupNotice';
import { SelectionBar } from './components/ShowcaseOverlays';
import ShowcaseFeedbackOverlay from './components/ShowcaseFeedbackOverlay';
import { useFeedback } from '../../feedback/useFeedback';
import { discardFeedbackByPresentation } from '../../feedback/feedbackStore';
import { getDowFromDateSP } from '../../shared/lib/date/calendarLabels';
import { getCalendarPlatformMode, buildGoogleCalendarUrl, buildIcsEvent } from './booking/calendarExport';
import { sanitizeTel } from '../../shared/lib/phone';

export default function Showcase({ user, userType, professionalRole = null, onLogout, initialBusiness = null }) {
  const { slug } = useParams();
  const initial = initialBusiness?.slug === slug ? initialBusiness : null;
  const navigate = useNavigate();
  const location = useLocation();
  const showcaseMessages = useMemo(() => ptBR?.showcase || {}, []);
  const getMsg = useCallback((key, fallback) => showcaseMessages?.[key] || fallback, [showcaseMessages]);

  const {
    business,
    sections,
    galleryPageRetry,
    servicesReady,
    reviewsReady,
    professionals,
    services,
    servicePagesByProfessional,
    reviews,
    reviewsHasMore,
    reviewsLoadingMore,
    galleryItems,
    galleryHasMore,
    galleryLoadingMore,
    billingStatus,
    loading,
    error,
    serverNow,
    clockUnavailable,
    fetchNowFromDb,
    refreshReviews,
    loadMoreReviews,
    loadMoreGallery,
    loadServicesPage,
    loadShowcase,
  } = useShowcaseBootstrap({
    slug,
    rpcSequence: NOW_RPC_SEQUENCE,
    getMsg,
    authUserId: user?.id || null,
    initialBusiness: initial,
  });

  const { group: businessGroup, status: businessGroupStatus, retry: retryBusinessGroup } =
    useBusinessGroup(business?.business_type, business?.business_group, business?.id);
  const bizV = showcaseMessages?.business || {};
  const sectionTitle = bizV?.section_title?.[businessGroup] ?? '';
  const counterSingular = ptBR?.showcase?.business?.counter_singular?.[businessGroup] ?? '';
  const counterPlural = ptBR?.showcase?.business?.counter_plural?.[businessGroup] ?? '';
  const emptyListMsg = ptBR?.showcase?.business?.empty_list?.[businessGroup] ?? ':(';

  const { showCustom, showSectionFailure, confirmCustom, refreshAfterAction } = useFeedback();
  const feedbackScopeRef = useRef(null);
  const announcedSectionFailures = useRef(new WeakSet());

  useEffect(() => {
    feedbackScopeRef.current = {};
    return () => {
      feedbackScopeRef.current = null;
      discardFeedbackByPresentation('showcase');
    };
  }, [slug, user?.id]);

  const showRetryableAlert = useCallback((message, run, section) => {
    const scope = feedbackScopeRef.current;
    if (!scope) return;
    showSectionFailure(message, {
      presentation: 'showcase',
      sequence: section?.sequence,
      useDefaultFailureMessage: Boolean(section),
      retry: {
        run,
        isCurrent: () => feedbackScopeRef.current === scope && (section?.isCurrent() ?? true),
      },
    });
  }, [showSectionFailure]);

  useEffect(() => {
    if (loading || !business?.id || !businessGroup) return;
    const messages = showcaseMessages.section_load_errors;

    const announce = (message, retry, section) => {
      if (announcedSectionFailures.current.has(retry)) return;
      announcedSectionFailures.current.add(retry);
      showRetryableAlert(message, retry, section);
    };

    for (const [key, section] of Object.entries(sections)) {
      if (section.status !== 'failed' || !section.isCurrent()) continue;
      const message = key === 'services' ? messages.services[businessGroup] : messages[key];
      announce(message, section.retry, section);
    }
    if (galleryPageRetry) announce(ptBR.alerts.gallery_page_failed, galleryPageRetry);
  }, [business?.id, businessGroup, galleryPageRetry, loading, sections, showcaseMessages, showRetryableAlert]);

  const [reviewRating, setReviewRating] = useState(0);
  const [reviewText, setReviewText] = useState('');
  const reviewFormRef = useRef(null);

  const openAlert = useCallback(({ title, body, buttonText, variant, sequence }) => {
    if (!feedbackScopeRef.current) return;
    showCustom({
      presentation: 'showcase',
      sequence,
      variant,
      title: title || showcaseMessages.generic_title,
      body: body || '',
      buttonText: buttonText || ptBR.alerts.actions.ok,
    });
  }, [showCustom, showcaseMessages]);

  const alertKey = useCallback((key) => {
    openAlert(showcaseMessages[key]);
  }, [openAlert, showcaseMessages]);

  const handleServicesPageError = () => {
    openAlert({
      title: bizV.load_more_error_title,
      body: bizV.load_more_error[businessGroup] ?? bizV.load_more_error.fallback,
    });
  };

  const handleReviewsLoadMoreError = (_error, retry) => {
    showRetryableAlert(showcaseMessages.reviews_load_more_error, retry);
  };

  const confirmKey = useCallback((key) => {
    if (!feedbackScopeRef.current) return Promise.resolve(false);
    return confirmCustom({ ...showcaseMessages[key], presentation: 'showcase' });
  }, [confirmCustom, showcaseMessages]);

  const isProfessional = user && userType === 'professional';
  const calendarPlatformMode = useMemo(() => getCalendarPlatformMode(), []);

  const {
    isFavorite,
    favoriteLoading,
    reviewLoading,
    checkFavorite,
    toggleFavorite: toggleFavoriteState,
    submitReview: submitReviewAction,
  } = useShowcaseInteractions({
    user,
    userType,
    businessId: business?.id,
    reviewRating,
    reviewText,
  });

  useEffect(() => {
    if (user && business?.id) checkFavorite();
  }, [checkFavorite, business?.id, user]);

  const toggleFavorite = async () => {
    if (!user) {
      alertKey('favorite_need_login');
      return;
    }
    if (!userType) {
      alertKey('profile_unconfirmed');
      return;
    }
    if (userType !== 'client') {
      alertKey('favorite_only_client');
      return;
    }
    if (!business?.id) {
      alertKey('favorite_invalid_business');
      return;
    }
    try {
      await toggleFavoriteState();
    } catch (error) {
      if (isRateLimitError(error)) {
        openAlert(ptBR.alerts.rate_limit_exceeded);
        return;
      }
      alertKey('favorite_toggle_error');
    }
  };

  const openReview = async () => {
    if (!user) {
      const ok = await confirmKey('review_need_login_confirm');
      if (ok) navigate('/login');
      return;
    }
    if (!userType) {
      alertKey('profile_unconfirmed');
      return;
    }
    if (userType !== 'client') {
      alertKey('review_only_client');
      return;
    }
    setReviewRating(0);
    setReviewText('');
    reviewFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const submitReview = async () => {
    if (!user) {
      const ok = await confirmKey('review_need_login_confirm');
      if (ok) navigate('/login');
      return;
    }
    if (!userType) {
      alertKey('profile_unconfirmed');
      return;
    }
    if (userType !== 'client') {
      alertKey('review_only_client');
      return;
    }
    if (!business?.id) {
      alertKey('review_invalid_business');
      return;
    }
    if (!Number.isInteger(reviewRating) || reviewRating < 1 || reviewRating > 5) return;
    const scope = feedbackScopeRef.current;
    const isCurrent = () => scope && feedbackScopeRef.current === scope;
    try {
      const published = await submitReviewAction();
      if (!published || !isCurrent()) return;
    } catch (error) {
      if (!isCurrent()) return;
      if (isRateLimitError(error)) {
        alertKey('review_rate_limit');
        return;
      }
      console.error('Showcase review send error:', error);
      alertKey('review_send_error');
      return;
    }

    setReviewRating(0);
    setReviewText('');
    await refreshAfterAction({
      successKey: 'showcase.review_sent',
      errorKey: 'showcase.review_refresh_error',
      refreshSuccessKey: 'showcase.review_refresh_succeeded',
      presentation: 'showcase',
      isCurrent,
      refresh: () => refreshReviews(business.id),
    });
  };

  const businessNameLabel = String(business?.name || '').trim() || 'Negócio';
  const {
    flow,
    hasSelectedServices,
    selectedServices,
    combinedService,
    calendarActionConfig,
    handleConfirmSelectedServices,
    handleClearSelectedServices,
    handleBookingConfirm,
    closeBooking,
    bookingSectionState,
  } = useShowcaseBooking({
    user,
    userType,
    todayISO: serverNow.date,
    fetchNowFromDb,
    confirmKey,
    alertKey,
    navigate,
    location,
    loading: loading || !!error || (!!business && !servicesReady),
    business,
    businessNameLabel,
    professionals,
    services,
    counterPlural,
    buildGoogleCalendarUrl,
    buildIcsEvent,
    calendarPlatformMode,
    billingStatus,
  });

  const {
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
  } = useShowcasePresentation({
    business,
    professionals,
    services,
    servicePagesByProfessional,
    reviews,
    galleryItems,
    isProfessional,
    isFavorite,
    reviewRating,
    serverNow,
    getPublicUrl,
    getDowFromDateSP,
    resolveInstagram,
    resolveFacebook,
  });

  useEffect(() => {
    if (!business?.name) return;
    const candidate = businessLogoUrl(business.logo_path, import.meta.env.VITE_SUPABASE_URL);
    return applyBusinessMetadataWithImage(buildBusinessMetadata(business, services, candidate), candidate, {
      applyMetadata: (metadata) => {
        const restoreMetadata = applyMetadata(metadata);
        const removeSchema = applyBusinessStructuredData(business, metadata.image);
        return () => { restoreMetadata(); removeSchema(); };
      },
    });
  }, [business, services]);

  const feedbackOverlay = <ShowcaseFeedbackOverlay isLight={isLight} />;

  if (loading && initial) return <>{feedbackOverlay}<PublicBusinessPreview business={initial} /></>;
  if (loading) return <>{feedbackOverlay}<div className="min-h-screen bg-black flex items-center justify-center"><div className="uppercase text-primary text-2xl font-normal animate-pulse">Carregando...</div></div></>;
  if (error) return <>{feedbackOverlay}<div className="min-h-screen bg-black flex items-center justify-center p-4"><div className="max-w-md w-full bg-dark-100 border border-red-500/40 rounded-custom p-8 text-center"><AlertCircle className="w-14 h-14 text-red-400 mx-auto mb-4" /><h1 className="text-2xl font-normal text-white mb-2">Houve um erro ao carregar</h1><p className="text-gray-400 mb-6">{error}</p><button type="button" onClick={loadShowcase} className="w-full px-6 py-3 bg-primary/20 border border-primary/50 text-primary rounded-button font-normal uppercase">Tentar novamente</button></div></div></>;
  if (!business) return <>{feedbackOverlay}<NotFound /></>;
  if (!businessGroup) return (
    <>{feedbackOverlay}<div className="min-h-screen bg-black flex items-center justify-center p-4">
      <BusinessGroupNotice status={businessGroupStatus} onRetry={retryBusinessGroup} />
    </div></>
  );

  return (
    <div className={`min-h-screen bg-vbg text-vtext${isLight ? ' showcase-light' : ''}${hasSelectedServices ? ' pb-[72px]' : ''}`}>
      {feedbackOverlay}

      <ShowcaseTopSection
        header={{
          backClass: styles.headerBack,
          reviewButton: styles.reviewButton,
          favoriteButton: styles.favoriteButton,
          isFavorite,
          favoriteLoading,
          isProfessional,
          heroBg: styles.heroBg,
        }}
        business={{
          business,
          logoUrl,
          averageRating,
          isLight,
          mediaColor: styles.mediaColor,
          addrClass: styles.addrClass,
          telClass: styles.telClass,
          socialIconCl: styles.socialIconCl,
          instagramUrl,
          facebookUrl,
        }}
        actions={{
          onBack: () => navigate(-1),
          onOpenReview: reviewsReady ? openReview : undefined,
          onToggleFavorite: toggleFavorite,
          sanitizeTel,
        }}
      />

      <ShowcaseProfessionalsSection
        cards={professionalsView}
        counterSingular={counterSingular}
        counterPlural={counterPlural}
      />

      {servicesReady && (
        <ShowcaseServicesSection
          cards={serviceCards}
          sectionTitle={sectionTitle}
          emptyListMsg={emptyListMsg}
          counterSingular={counterSingular}
          counterPlural={counterPlural}
          onLoadPage={loadServicesPage}
          onLoadPageError={handleServicesPageError}
          booking={{
            ...bookingSectionState,
            isProfessional: isProfessional && !bookingSectionState.isAssistedBooking,
            isLight,
          }}
        />
      )}

      <ShowcaseGallerySection
        items={galleryView}
        hasMore={galleryHasMore && !galleryPageRetry}
        loadingMore={galleryLoadingMore}
        onLoadMore={loadMoreGallery}
      />

      {reviewsReady && (
        <PublicReviewsSection
          commentLimit={FIELD_LIMITS.reviews_comment}
          isProfessional={isProfessional}
          reviews={reviewsView}
          businessNameLabel={businessNameLabel}
          isLight={isLight}
          reviewRef={reviewFormRef}
          reviewState={{
            nota: reviewRating,
            text: reviewText,
            loading: reviewLoading,
          }}
          reviewActions={{
            setNota: setReviewRating,
            setText: setReviewText,
            onSubmit: submitReview,
          }}
          pagination={{
            hasMore: reviewsHasMore,
            loadingMore: reviewsLoadingMore,
            onLoadMore: loadMoreReviews,
            onLoadMoreError: handleReviewsLoadMoreError,
          }}
        />
      )}

      <SelectionBar items={selectedServices} counterSingular={counterSingular} counterPlural={counterPlural} onConfirm={handleConfirmSelectedServices} onClear={handleClearSelectedServices} isLight={isLight} />

      {flow.step === 'booking' && combinedService && (
        <BookingCalendar
          professional={flow.professional}
          service={combinedService}
          todayISO={serverNow.date}
          officialTimeUnavailable={clockUnavailable}
          onRetryOfficialTime={fetchNowFromDb}
          businessId={business.id}
          businessGroup={businessGroup}
          actorUserId={user?.id}
          assistedClientId={bookingSectionState.isAssistedBooking ? bookingSectionState.assistedClientId : null}
          assistedBooking={bookingSectionState.isAssistedBooking}
          onConfirm={handleBookingConfirm}
          onClose={closeBooking}
          activeTheme={activeTheme}
          onAlert={openAlert}
        />
      )}

      <BookingConfirmedModal
        open={flow.step === 'confirmed'}
        booking={flow}
        styles={{
          bg: styles.confirmationBg,
          title: styles.confirmationTitle,
          time: styles.confirmationTime,
          data: styles.confirmationDate,
          sub: styles.confirmationSubtitle,
          actionBtn: styles.confirmationActionButton,
          box: isLight ? 'bg-[#f8f2eb] border-[#ccb59f]' : 'bg-white/5 border-white/10',
          hint: isLight ? 'text-[#9a6c4c]' : 'text-[#c7b19c]',
          secondaryBtn: isLight ? 'border-[#c6a98d] text-[#4a2f1d] hover:bg-[#ead9c9]' : 'border-white/15 text-white hover:bg-white/8',
        }}
        calendarActionConfig={calendarActionConfig}
        formatDateBR={formatDateBR}
        onClose={closeBooking}
        navigate={navigate}
        assistedBooking={bookingSectionState.isAssistedBooking}
        assistedReturnTo={bookingSectionState.assistedReturnTo}
        businessId={business.id}
      />


      <AppFooter userType={userType} professionalRole={professionalRole} onLogout={onLogout} />
    </div>
  );
}
