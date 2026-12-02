const PLAN_CODES = ['essential', 'professional', 'premium'];
export const DEFAULT_PLAN_CODE = 'professional';
const SELECTED_PLAN_STORAGE_KEY = 'comvaga:selected-plan';
const PLAN_QUERY_PARAM = 'plan';

export function normalizePlanCode(value) {
  const code = String(value || '').trim().toLowerCase();
  return PLAN_CODES.includes(code) ? code : null;
}

export function getPlanFromSearch(searchParams) {
  if (typeof searchParams?.get !== 'function') return null;
  return normalizePlanCode(searchParams.get(PLAN_QUERY_PARAM))
    ?? normalizePlanCode(searchParams.get('plano'));
}

export function planSignupPath(planCode) {
  const searchParams = new URLSearchParams({ [PLAN_QUERY_PARAM]: planCode });
  return `/cadastro/profissional?${searchParams}`;
}

export function saveSelectedPlanIntent(planCode) {
  const normalized = normalizePlanCode(planCode);
  if (!normalized || typeof window === 'undefined') return null;
  try {
    window.localStorage.setItem(SELECTED_PLAN_STORAGE_KEY, normalized);
  } catch {
    return null;
  }
  return normalized;
}

export function getSelectedPlanIntent() {
  if (typeof window === 'undefined') return null;
  try {
    return normalizePlanCode(window.localStorage.getItem(SELECTED_PLAN_STORAGE_KEY));
  } catch {
    return null;
  }
}

export function clearSelectedPlanIntent() {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(SELECTED_PLAN_STORAGE_KEY);
  } catch {
    return;
  }
}
