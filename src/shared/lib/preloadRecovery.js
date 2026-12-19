const reloadKey = 'comvaga-preload-reload';
const reloadCooldownMs = 60_000;
let reloadRequested = false;
let reloadTimer;
let noticeDeferred = false;
let navigationStarted = false;
const listeners = new Set();

export function isRecoverableLazyLoadError(error) {
  const text = `${error?.name || ''} ${error?.message || ''}`.toLowerCase();
  return text.includes('failed to fetch dynamically imported module')
    || text.includes('importing a module script failed')
    || text.includes('error loading dynamically imported module')
    || text.includes('loading chunk')
    || text.includes('chunkloaderror')
    || text.includes('did not return a default export')
    || text.includes("cannot read properties of undefined (reading 'default')");
}

export function subscribePreloadRecovery(listener) {
  listeners.add(listener);
  if (reloadRequested) listener();
  return () => listeners.delete(listener);
}

export function isPreloadReloadPending() {
  return reloadRequested;
}

export function reloadCurrentPage() {
  clearTimeout(reloadTimer);
  navigationStarted = true;
  window.location.reload();
}

export function requestPreloadReload() {
  if (reloadRequested) return true;

  const now = Date.now();
  let retriedRecently = false;
  try {
    const previousAttempt = Number(window.sessionStorage.getItem(reloadKey));
    retriedRecently = Number.isFinite(previousAttempt) && now - previousAttempt < reloadCooldownMs;
  } catch {
    const navigationEntry = window.performance?.getEntriesByType?.('navigation')?.[0];
    retriedRecently = navigationEntry?.type === 'reload';
  }
  if (retriedRecently) return false;

  reloadRequested = true;
  try {
    window.sessionStorage.setItem(reloadKey, String(now));
  } catch {
    // Storage restrictions must not prevent the in-memory recovery guard.
  }
  // Let preparing consumers present recovery before navigating away.
  reloadTimer = setTimeout(reloadCurrentPage, 0);
  listeners.forEach((listener) => listener());
  return true;
}

export function deferPreloadReload(delayMs) {
  if (!reloadRequested) return false;
  if (!noticeDeferred && !navigationStarted) {
    noticeDeferred = true;
    clearTimeout(reloadTimer);
    reloadTimer = setTimeout(reloadCurrentPage, delayMs);
  }
  return true;
}
