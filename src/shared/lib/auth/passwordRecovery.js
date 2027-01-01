const STORAGE_KEY = 'comvaga-password-recovery';

function hasPasswordRecoveryUrl(href) {
  const url = new URL(href);
  if (url.pathname === '/reset-password') return true;
  const hashRaw = url.hash.replace(/^#/, '');
  const hashParams = new URLSearchParams(
    hashRaw.startsWith('?') ? hashRaw.slice(1) : hashRaw
  );
  const type = url.searchParams.get('type') || hashParams.get('type');
  return type === 'recovery';
}

// Capture the intent before Auth can consume and remove the URL parameters.
export function markPasswordRecoveryFromUrl() {
  if (typeof window === 'undefined') return;
  try {
    if (hasPasswordRecoveryUrl(window.location.href)) {
      window.sessionStorage?.setItem(STORAGE_KEY, '1');
    }
  } catch (error) {
    console.warn('Falha ao marcar troca de senha.', error);
  }
}

export function isPasswordRecoveryUrl() {
  if (typeof window === 'undefined') return false;
  try {
    if (window.sessionStorage?.getItem(STORAGE_KEY) === '1') return true;
  } catch {
    // The URL remains usable when session storage is unavailable.
  }
  const href = window.location.href || '';
  try {
    return hasPasswordRecoveryUrl(href);
  } catch {
    return href.includes('/reset-password') || href.includes('type=recovery');
  }
}

export function clearPasswordRecoveryState() {
  try {
    window.sessionStorage?.removeItem(STORAGE_KEY);
  } catch (error) {
    console.warn('Falha ao limpar estado de troca de senha.', error);
  }
}
