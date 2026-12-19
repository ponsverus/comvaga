import { lazy } from 'react';
import { capturePreloadContext, isPreloadReloadPending, isRecoverableLazyLoadError, loadPreloadModule, requestPreloadReload } from '../shared/lib/preloadRecovery';

const LAZY_RELOAD_STORAGE_KEY = 'comvaga:lazy-route-reload:v1';

function lazyRoute(loader, pageName) {
  return lazy(async () => {
    const isCurrent = capturePreloadContext();
    const reloadKey = typeof window === 'undefined'
      ? null
      : `${LAZY_RELOAD_STORAGE_KEY}:${window.location.pathname}:${pageName}`;
    try {
      const mod = await loadPreloadModule(loader, { kind: 'route', isCurrent, retryKey: reloadKey });
      if (mod?.default) {
        if (reloadKey) {
          try {
            window.sessionStorage?.removeItem(reloadKey);
          } catch {
            // A storage restriction must not prevent a valid route from loading.
          }
        }
        return mod;
      }
      const error = new TypeError(`Lazy route "${pageName}" did not return a default export.`);
      error.code = 'LAZY_ROUTE_MISSING_EXPORT';
      throw error;
    } catch (error) {
      if (!isCurrent()) throw error;
      if (isPreloadReloadPending()) return new Promise(() => {});
      if (isRecoverableLazyLoadError(error) && requestPreloadReload({ kind: 'route', retryKey: reloadKey })) {
        return new Promise(() => {});
      }
      throw error;
    }
  });
}
export const Dashboard = lazyRoute(() => import('../pages/dashboard/Dashboard'), 'Dashboard');
export const Showcase = lazyRoute(() => import('../pages/showcase/Showcase'), 'Showcase');
export const ClientArea = lazyRoute(() => import('../pages/clientArea/ClientArea'), 'ClientArea');
export const CreateBusiness = lazyRoute(() => import('../pages/business/CreateBusiness'), 'CreateBusiness');
export const ProfessionalAccount = lazyRoute(() => import('../pages/professionalAccount/ProfessionalAccount'), 'ProfessionalAccount');
export const SelectBusiness = lazyRoute(() => import('../pages/business/SelectBusiness'), 'SelectBusiness');
export const SelectPartnerBusiness = lazyRoute(() => import('../pages/business/SelectPartnerBusiness'), 'SelectPartnerBusiness');
export const SignupProfessionalResume = lazyRoute(() => import('../pages/signup/SignupProfessionalResume'), 'SignupProfessionalResume');
