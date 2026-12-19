import { handlePreloadError } from './shared/lib/preloadRecovery';

window.addEventListener('vite:preloadError', handlePreloadError);
