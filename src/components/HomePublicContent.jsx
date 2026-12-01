import { getSupportHref } from '../support';
import ShowcaseReviewsSection from '../pages/showcase/sections/ShowcaseReviewsSection.jsx';
import HomeHeader from './home/HomeHeader.jsx';
import HomeHeroSection from './home/HomeHeroSection.jsx';
import HomeHowItWorksSection from './home/HomeHowItWorksSection.jsx';
import HomeBenefitsSection from './home/HomeBenefitsSection.jsx';
import HomeShowcaseShowcaseSection from './home/HomeShowcaseSection.jsx';
import HomePlansSection from './home/HomePlansSection.jsx';
import HomeFinalCtaSection from './home/HomeFinalCtaSection.jsx';
import HomeFooter from './home/HomeFooter.jsx';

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
  supportHref = getSupportHref(),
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
      <HomeShowcaseShowcaseSection />
      <HomePlansSection plansSectionRef={plansSectionRef} />
      <HomeFinalCtaSection />
      <ShowcaseReviewsSection
        isProfessional={false}
        title="Depoimentos sobre a Comvaga"
        reviews={appReviews?.items || []}
        rating={appReviews?.rating}
        businessNameLabel="COMVAGA"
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
        supportHref={supportHref}
        handleLogoutClick={handleLogoutClick}
      />
    </div>
  );
}
