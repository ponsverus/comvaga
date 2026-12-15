import { FIELD_LIMITS } from '../../../shared/lib/fieldLimits.js';
import PublicReviewsSection from '../../../features/reviews/PublicReviewsSection.jsx';
import HomeHeader from './HomeHeader.jsx';
import HomeHeroSection from './HomeHeroSection.jsx';
import HomeHowItWorksSection from './HomeHowItWorksSection.jsx';
import HomeBenefitsSection from './HomeBenefitsSection.jsx';
import HomeShowcaseSection from './HomeShowcaseSection.jsx';
import HomePlansSection from './HomePlansSection.jsx';
import HomeFinalCtaSection from './HomeFinalCtaSection.jsx';
import HomeFooter from './HomeFooter.jsx';

export default function HomePublicContent({
  SearchBoxComponent,
  searchOpen,
  setSearchOpen,
  searchTerm,
  setSearchTerm,
  searchResults,
  setSearchResults,
  searching,
  searchFailed,
  plansSectionRef,
  isLogged,
  loggedAreaLink,
  loggedAreaLabel,
  showProfessionalAccountLink,
  handleLogoutClick,
  appReviews,
}) {
  return (
    <div className="min-h-screen bg-black text-white relative">
      <HomeHeader
        SearchBoxComponent={SearchBoxComponent}
        searchOpen={searchOpen}
        setSearchOpen={setSearchOpen}
        searchTerm={searchTerm}
        setSearchTerm={setSearchTerm}
        searchResults={searchResults}
        setSearchResults={setSearchResults}
        searching={searching}
        searchFailed={searchFailed}
      />
      <HomeHeroSection />
      <HomeHowItWorksSection />
      <HomeBenefitsSection />
      <HomeShowcaseSection />
      <HomePlansSection plansSectionRef={plansSectionRef} />
      <HomeFinalCtaSection />
      <PublicReviewsSection
        commentLimit={FIELD_LIMITS.app_reviews_comment}
        isProfessional={false}
        title="Depoimentos sobre a Comvaga"
        reviews={appReviews?.items || []}
        rating={appReviews?.rating}
        businessNameLabel="Comvaga"
        isLight={false}
        reviewState={appReviews?.form}
        reviewActions={appReviews?.actions}
        pagination={appReviews?.pagination}
      />
      <HomeFooter
        isLogged={isLogged}
        loggedAreaLink={loggedAreaLink}
        loggedAreaLabel={loggedAreaLabel}
        showProfessionalAccountLink={showProfessionalAccountLink}
        handleLogoutClick={handleLogoutClick}
      />
    </div>
  );
}
