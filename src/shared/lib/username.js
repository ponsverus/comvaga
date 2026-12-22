import { FIELD_LIMITS } from './fieldLimits.js';
const RESERVED_USERNAMES = new Set(['admin', 'administrator', 'administrador', 'suporte', 'support', 'comvaga', 'login', 'signup', 'cadastro', 'api', 'www', 'root', 'system']);
export function normalizeUsername(value) {
  return String(value ?? '').trim().replace(/^@/, '').toLowerCase();
}
export function isValidUsername(value) {
  return typeof value === 'string' && value.length >= FIELD_LIMITS.users_username_min && value.length <= FIELD_LIMITS.users_username_max
    && /^[a-z0-9_][a-z0-9._]*[a-z0-9_]$/.test(value)
    && !value.includes('..') && !RESERVED_USERNAMES.has(value);
}
