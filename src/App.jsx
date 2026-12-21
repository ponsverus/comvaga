import { Suspense, useCallback } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router';
import { normalizeOnboardingStatus } from './shared/lib/auth/profileAccess';
import WhatsAppFloatingButton from './features/support/WhatsAppFloatingButton';
import PublicBusinessPreview from './pages/showcase/components/PublicBusinessPreview.js';
import HomePublicPreview from './pages/home/components/HomePublicPreview.jsx';
import FeedbackProvider from './feedback/FeedbackProvider';
import { getSupportHref } from './shared/lib/support/support';
import { SupportHrefContext } from './shared/lib/support/supportContext';

import Home                   from './pages/home/Home';
import Login                  from './pages/auth/Login';
import SignupChoice           from './pages/signup/SignupChoice';
import SignupClient           from './pages/signup/SignupClient';
import SignupProfessional     from './pages/signup/SignupProfessional';
import PartnerSignup       from './pages/signup/PartnerSignup';
import PartnerLogin          from './pages/auth/PartnerLogin';
import ResetPassword          from './pages/auth/ResetPassword';
import NotFound               from './shared/ui/NotFound';
import About                  from './pages/institutional/About';
import PrivacyPolicy          from './pages/institutional/legal/PrivacyPolicy';
import TermsOfUse             from './pages/institutional/legal/TermsOfUse';
import BlogRoutes              from './pages/blog/BlogRoutes';

import {
  Dashboard,
  Showcase,
  ClientArea,
  CreateBusiness,
  ProfessionalAccount,
  SelectPartnerBusiness,
  SignupProfessionalResume,
} from './app/lazyPages';
import {
  FullScreenLoading,
  ProfileRouteGate,
  ProfileConfirmationNotice,
  RouteErrorGuard,
  PublicRouteLoading,
  ScrollToTopOnRouteChange,
  RecoveryWatcher,
  LogoutRedirectResetter,
  PostLoginRedirect,
  SelectBusinessRouteGuard,
} from './app/RouteSupport';
import { useAppSession } from './app/useAppSession';

export default function App({ initialBusiness = null }) {
  const {
    user, userType, onboardingStatus, professionalRole, accessState,
    booting, typeLoading, fatalError, inRecovery, postLogoutRedirect,
    beginAuthFlow, endAuthFlow, setRecoveryMode, setPostLogoutRedirect,
    handleLocalSessionEnded, handleLogin, handleLogout, handleRetry,
  } = useAppSession();

  const isLoggedIn = !!user;
  const metadataPartnerSignup = user?.user_metadata?.partner_signup === true
    || String(user?.user_metadata?.partner_signup || '').toLowerCase() === 'true';
  const isPartnerSignup = professionalRole === 'partner' || metadataPartnerSignup;

  const getPostLoginPath = useCallback((type, currentAccessState, status, role = professionalRole) => {
    if (type !== 'professional') return '/minha-area';
    if (role === 'partner') return '/selecionar-negocio-parceiro';
    if (currentAccessState === 'owner_resume' || normalizeOnboardingStatus(type, status) === 'pending') {
      return '/cadastro/profissional/retomada';
    }
    return '/dashboard';
  }, [professionalRole]);

  const currentPath = globalThis.location?.pathname || '';
  const matchesInitialRoute = initialBusiness && currentPath === `/v/${initialBusiness.slug}`;
  const isBlogRoute = currentPath === '/blog' || currentPath.startsWith('/blog/');
  const initialPreview = matchesInitialRoute
    ? <PublicBusinessPreview business={initialBusiness} />
    : isBlogRoute
      ? <BlogRoutes />
      : currentPath === '/'
        ? <HomePublicPreview />
        : <FullScreenLoading />;
  if (booting) return <Router>{initialPreview}</Router>;

  return <SupportHrefContext.Provider value={getSupportHref(isLoggedIn ? userType : null)}>
    <Router>
      <ProfileRouteGate fatalError={fatalError} inRecovery={inRecovery} isLoggedIn={isLoggedIn} userType={userType} onRetry={handleRetry}>
      <FeedbackProvider>
        <RecoveryWatcher onChange={setRecoveryMode} />
        <LogoutRedirectResetter redirectPath={postLogoutRedirect} onClear={() => setPostLogoutRedirect(null)} />
        <ScrollToTopOnRouteChange />
        <WhatsAppFloatingButton />

        <RouteErrorGuard>
          <Suspense fallback={<PublicRouteLoading initialBusiness={initialBusiness} />}>
            <Routes>
            <Route path="/" element={<Home user={isLoggedIn ? user : null} userType={isLoggedIn ? userType : null} professionalRole={isLoggedIn ? professionalRole : null} onLogout={handleLogout} />} />

            <Route path="/privacidade" element={<PrivacyPolicy />} />
            <Route path="/termos" element={<TermsOfUse />} />
            <Route path="/sobre" element={<About />} />
            <Route path="/blog/*" element={<BlogRoutes nested />} />

            <Route path="/reset-password" element={<ResetPassword />} />

            <Route path="/login" element={
              inRecovery ? <ResetPassword defaultRedirect="/login" />
              : isLoggedIn && userType ? <PostLoginRedirect userType={userType} fallback={getPostLoginPath(userType, accessState, onboardingStatus)} />
              : <>
                  <Login
                    onLogin={handleLogin}
                    beginAuthFlow={beginAuthFlow}
                    endAuthFlow={endAuthFlow}
                  />
                  {fatalError && <ProfileConfirmationNotice key={fatalError.kind} error={fatalError} onRetry={handleRetry} />}
                </>
            } />

            <Route path="/cadastro/parceiro" element={
              isLoggedIn && userType
                ? <PostLoginRedirect userType={userType} fallback={getPostLoginPath(userType, accessState, onboardingStatus)} />
                : <PartnerSignup />
            } />

            <Route path="/login/parceiro" element={
              inRecovery
                ? <ResetPassword defaultRedirect="/login/parceiro" />
                : isLoggedIn && userType
                  ? <PostLoginRedirect userType={userType} fallback={getPostLoginPath(userType, accessState, onboardingStatus)} />
                  : <>
                      <PartnerLogin
                        onLogin={handleLogin}
                        beginAuthFlow={beginAuthFlow}
                        endAuthFlow={endAuthFlow}
                      />
                      {fatalError && <ProfileConfirmationNotice key={fatalError.kind} error={fatalError} onRetry={handleRetry} />}
                    </>
            } />

            <Route path="/cadastro" element={
              isLoggedIn && userType
                ? <PostLoginRedirect userType={userType} fallback={getPostLoginPath(userType, accessState, onboardingStatus)} />
                : <SignupChoice />
            } />

            <Route path="/cadastro/cliente" element={
              isLoggedIn && userType ? <PostLoginRedirect userType={userType} fallback={getPostLoginPath(userType, accessState, onboardingStatus)} />
              : <SignupClient />
            } />

            <Route path="/cadastro/profissional" element={
              isLoggedIn && userType ? <PostLoginRedirect userType={userType} fallback={getPostLoginPath(userType, accessState, onboardingStatus)} />
              : <SignupProfessional />
            } />

            <Route path="/cadastro/profissional/retomada" element={
              isLoggedIn ? (
                typeLoading ? <FullScreenLoading text="Carregando..." />
                : userType === 'professional'
                  ? isPartnerSignup && accessState === 'owner_resume'
                    ? <Navigate to="/selecionar-negocio-parceiro" />
                    : accessState === 'owner_resume'
                    ? <SignupProfessionalResume user={user} onLogin={handleLogin} />
                    : <Navigate to={getPostLoginPath(userType, accessState, onboardingStatus)} />
                  : userType ? <Navigate to="/minha-area" />
                  : <Navigate to="/login" />
              ) : <Navigate to="/login" />
            } />

            <Route path="/dashboard" element={
              isLoggedIn ? (
                typeLoading ? <FullScreenLoading text="Carregando..." />
                : userType === 'professional'
                  ? accessState === 'owner_resume'
                    ? <Navigate to={getPostLoginPath(userType, accessState, onboardingStatus)} />
                    : <Dashboard user={user} onLogout={handleLogout} userType={userType} professionalRole={professionalRole} />
                : userType ? <Navigate to="/minha-area" />
                : <Navigate to={postLogoutRedirect || "/login"} />
              ) : <Navigate to={postLogoutRedirect || "/login"} />
            } />

            <Route path="/minha-area" element={
              isLoggedIn ? (
                typeLoading ? <FullScreenLoading text="Carregando..." />
                : userType === 'client' ? <ClientArea user={user} onLogout={handleLogout} userType={userType} />
                : userType ? <Navigate to={getPostLoginPath(userType, accessState, onboardingStatus)} />
                : <Navigate to="/login" />
              ) : <Navigate to="/login" />
            } />

            <Route path="/v/:slug" element={<Showcase initialBusiness={initialBusiness} user={isLoggedIn ? user : null} userType={isLoggedIn ? userType : null} professionalRole={professionalRole} onLogout={handleLogout} />} />

            <Route path="/criar-negocio" element={
              isLoggedIn ? (
                typeLoading ? <FullScreenLoading text="Carregando..." />
                : userType === 'professional'
                  ? accessState === 'owner_resume'
                    ? <Navigate to={getPostLoginPath(userType, accessState, onboardingStatus)} />
                    : professionalRole === 'partner'
                        ? <Navigate to="/selecionar-negocio-parceiro" replace />
                        : <CreateBusiness user={user} />
                : userType ? <Navigate to="/minha-area" />
                : <Navigate to={postLogoutRedirect || "/login"} />
              ) : <Navigate to={postLogoutRedirect || "/login"} />
            } />

            <Route path="/selecionar-negocio" element={
              isLoggedIn ? (
                typeLoading ? <FullScreenLoading text="Carregando..." />
                : userType === 'professional'
                  ? accessState === 'owner_resume'
                    ? <Navigate to={getPostLoginPath(userType, accessState, onboardingStatus)} />
                    : <SelectBusinessRouteGuard user={user} onLogout={handleLogout} onSessionExpired={handleLocalSessionEnded} professionalRole={professionalRole} />
                : userType ? <Navigate to="/minha-area" />
                : <Navigate to={postLogoutRedirect || "/login"} />
              ) : <Navigate to={postLogoutRedirect || "/login"} />
            } />

            <Route path="/selecionar-negocio-parceiro" element={
              isLoggedIn ? (
                typeLoading ? <FullScreenLoading text="Carregando..." />
                : userType === 'professional' && professionalRole === 'partner'
                  ? <SelectPartnerBusiness user={user} onLogout={handleLogout} />
                : userType === 'professional'
                  ? <Navigate to={getPostLoginPath(userType, accessState, onboardingStatus)} />
                : userType ? <Navigate to="/minha-area" />
                : <Navigate to={postLogoutRedirect || "/login"} />
              ) : <Navigate to={postLogoutRedirect || "/login/parceiro"} />
            } />

            <Route path="/conta-profissional" element={
              isLoggedIn ? (
                typeLoading ? <FullScreenLoading text="Carregando..." />
                : userType === 'professional'
                  ? accessState === 'owner_resume' && professionalRole !== 'partner'
                    ? <Navigate to={getPostLoginPath(userType, accessState, onboardingStatus)} />
                    : <ProfessionalAccount user={user} onLogout={handleLogout} professionalRole={professionalRole} />
                : userType ? <Navigate to="/minha-area" />
                : <Navigate to={postLogoutRedirect || "/login"} />
              ) : <Navigate to={postLogoutRedirect || "/login"} />
            } />

            <Route path="*" element={<NotFound />} />
            </Routes>
          </Suspense>
        </RouteErrorGuard>
      </FeedbackProvider>
      </ProfileRouteGate>
    </Router>
  </SupportHrefContext.Provider>;
}
