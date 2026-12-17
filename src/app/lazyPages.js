import { lazy } from 'react';

const LAZY_RELOAD_STORAGE_KEY = 'comvaga:lazy-route-reload:v1';

function isRecoverableLazyLoadError(error) {
  const text = `${error?.name || ''} ${error?.message || ''}`.toLowerCase();
  return text.includes('failed to fetch dynamically imported module')
    || text.includes('importing a module script failed')
    || text.includes('error loading dynamically imported module')
    || text.includes('loading chunk')
    || text.includes('chunkloaderror')
    || text.includes('did not return a default export')
    || text.includes("cannot read properties of undefined (reading 'default')");
}

function reloadOnceForLazyRoute(key) {
  if (typeof window === 'undefined' || !key) return false;

  try {
    if (window.sessionStorage?.getItem(key) === '1') return false;
    window.sessionStorage?.setItem(key, '1');
    window.location.reload();
    return true;
  } catch {
    return false;
  }
}

function lazyRoute(loader, pageName) {
  return lazy(async () => {
    const reloadKey = typeof window === 'undefined'
      ? null
      : `${LAZY_RELOAD_STORAGE_KEY}:${window.location.pathname}:${pageName}`;
    try {
      const mod = await loader();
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
      throw new TypeError(`Lazy route "${pageName}" did not return a default export.`);
    } catch (error) {
      if (isRecoverableLazyLoadError(error) && reloadOnceForLazyRoute(reloadKey)) {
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
