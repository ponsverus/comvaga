import { requestPreloadReload } from './shared/lib/preloadRecovery';

window.addEventListener('vite:preloadError', (event) => {
  if (requestPreloadReload()) event.preventDefault();
});
