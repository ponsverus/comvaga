import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { clearPasswordRecoveryState, isPasswordRecoveryUrl, markPasswordRecoveryFromUrl } from '../../src/shared/lib/auth/passwordRecovery.js';

const createClient = vi.hoisted(() => vi.fn());
vi.mock('@supabase/supabase-js', () => ({ createClient }));

beforeEach(() => {
  window.history.replaceState(null, '', '/');
  sessionStorage.clear();
  vi.resetModules();
  createClient.mockReset();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  window.history.replaceState(null, '', '/');
  sessionStorage.clear();
});

it.each([
  ['/reset-password', true],
  ['/login?type=recovery', true],
  ['/login#type=recovery', true],
  ['/login#?type=recovery', true],
  ['/login?type=signup#type=recovery', false],
  ['/login?type=recovery#type=signup', true],
  ['/login?type=signup', false],
  ['/login?code=fixture-authorization-code', false],
  ['/login#access_token=fixture-token', false],
  ['/login#type=signup', false],
  ['/login?next=/reset-password', false],
  ['/login?note=type%3Drecovery', false],
])('recognizes and captures the same recovery intent at %s', (path, expected) => {
  window.history.replaceState(null, '', path);
  expect(isPasswordRecoveryUrl()).toBe(expected);
  markPasswordRecoveryFromUrl();
  // Simulates Auth consuming the link parameters and changing the location.
  window.history.replaceState(null, '', '/login');
  expect(isPasswordRecoveryUrl()).toBe(expected);
  clearPasswordRecoveryState();
  expect(isPasswordRecoveryUrl()).toBe(false);
});

it('captures recovery before the real Supabase initialization point', async () => {
  vi.stubEnv('VITE_SUPABASE_URL', 'https://fixture.invalid');
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fixture-key');
  window.history.replaceState(null, '', '/login#type=recovery');
  createClient.mockImplementation((_url, _key, options) => {
    expect(options.auth.detectSessionInUrl).toBe(true);
    expect(sessionStorage.getItem('comvaga-password-recovery')).toBe('1');
    window.history.replaceState(null, '', '/login');
    return {};
  });
  await import('../../src/shared/api/supabase.js');
  expect(createClient).toHaveBeenCalledTimes(1);
  expect(isPasswordRecoveryUrl()).toBe(true);
  clearPasswordRecoveryState();
  expect(isPasswordRecoveryUrl()).toBe(false);
});

it('does not lose URL recognition when storage is blocked', () => {
  window.history.replaceState(null, '', '/login?type=recovery');
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('storage blocked'); });
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('storage blocked'); });
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  expect(() => markPasswordRecoveryFromUrl()).not.toThrow();
  expect(warn).toHaveBeenCalled();
  expect(isPasswordRecoveryUrl()).toBe(true);
});
