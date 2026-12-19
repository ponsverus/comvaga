const reloadKey = 'comvaga-preload-reload';
const reloadCooldownMs = 60_000;
let reloadRequested = false;
let reloadKind = null;
let reloadTimer;
let noticeDeferred = false;
let navigationStarted = false;
const listeners = new Set();
const managedLoads = new Set();
const preloadErrors = new WeakSet();
const claimedErrors = new WeakSet();

function isObject(value) {
  return value !== null && (typeof value === 'object' || typeof value === 'function');
}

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

export function capturePreloadContext({ pathnameOnly = false } = {}) {
  if (typeof window === 'undefined') return () => true;
  const { pathname, search } = window.location;
  const key = window.history?.state?.key;
  return () => window.location.pathname === pathname
    && (pathnameOnly || (window.location.search === search && window.history?.state?.key === key));
}

export function subscribePreloadRecovery(listener, { kind = 'pdf', isCurrent = () => true } = {}) {
  const entry = { listener, kind, isCurrent };
  listeners.add(entry);
  if (reloadRequested && reloadKind === kind && isCurrent()) listener();
  return () => listeners.delete(entry);
}

export function isPreloadReloadPending() {
  return reloadRequested;
}

export function reloadCurrentPage() {
  clearTimeout(reloadTimer);
  navigationStarted = true;
  window.location.reload();
}

export function requestPreloadReload({ kind = 'global', retryKey } = {}) {
  if (typeof window === 'undefined') return false;
  if (reloadRequested) {
    if (kind !== 'pdf' && reloadKind === 'pdf' && !navigationStarted) {
      reloadKind = kind;
      clearTimeout(reloadTimer);
      reloadTimer = setTimeout(reloadCurrentPage, 0);
    }
    return true;
  }

  const now = Date.now();
  let retriedRecently = false;
  try {
    const previousAttempt = Number(window.sessionStorage.getItem(reloadKey));
    retriedRecently = (Number.isFinite(previousAttempt) && now - previousAttempt < reloadCooldownMs)
      || Boolean(retryKey && window.sessionStorage.getItem(retryKey) === '1');
  } catch {
    retriedRecently = window.performance?.getEntriesByType?.('navigation')?.[0]?.type === 'reload';
  }
  if (retriedRecently) return false;

  reloadRequested = true;
  reloadKind = kind;
  try {
    window.sessionStorage.setItem(reloadKey, String(now));
    if (retryKey) window.sessionStorage.setItem(retryKey, '1');
  } catch {
    // Storage restrictions must not prevent the in-memory recovery guard.
  }
  reloadTimer = setTimeout(reloadCurrentPage, 0);
  for (const entry of listeners) {
    if (entry.kind === kind && entry.isCurrent()) entry.listener();
  }
  return true;
}

export function deferPreloadReload(delayMs) {
  if (!reloadRequested || reloadKind !== 'pdf') return false;
  if (!noticeDeferred && !navigationStarted) {
    noticeDeferred = true;
    clearTimeout(reloadTimer);
    reloadTimer = setTimeout(reloadCurrentPage, delayMs);
  }
  return true;
}

export async function loadPreloadModule(loader, { kind, isCurrent, retryKey } = {}) {
  const load = {};
  const current = isCurrent ?? (() => [...listeners].some((entry) => entry.kind === kind && entry.isCurrent()));
  managedLoads.add(load);
  try {
    return await loader();
  } catch (error) {
    if (isObject(error)) claimedErrors.add(error);
    if (current() && ((isObject(error) && preloadErrors.has(error)) || isRecoverableLazyLoadError(error))) {
      requestPreloadReload({ kind, retryKey });
    }
    throw error;
  } finally {
    managedLoads.delete(load);
  }
}

export function handlePreloadError(event) {
  const error = event.payload;
  if (isObject(error)) preloadErrors.add(error);
  if (managedLoads.size === 0) {
    if (requestPreloadReload()) event.preventDefault();
    return;
  }
  // Preserve the original rejection so its loader can identify the current owner.
  setTimeout(() => {
    if (!isObject(error) || !claimedErrors.has(error)) requestPreloadReload();
  }, 0);
}
