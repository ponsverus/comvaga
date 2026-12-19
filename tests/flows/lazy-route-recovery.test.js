import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const route = vi.hoisted(() => ({ error: null }));
vi.mock('react', () => ({ lazy: (loader) => loader }));
vi.mock('../../src/pages/dashboard/Dashboard', () => ({
  get default() {
    if (route.error) throw route.error;
    return () => null;
  },
}));

const key = 'comvaga:lazy-route-reload:v1:/dashboard:Dashboard';
let storage;
let reload;

async function loadDashboard() {
  vi.resetModules();
  const { Dashboard } = await import('../../src/app/lazyPages');
  return Dashboard;
}

beforeEach(() => {
  route.error = null;
  storage = new Map();
  reload = vi.fn();
  vi.stubGlobal('window', {
    location: { pathname: '/dashboard', reload },
    sessionStorage: {
      getItem: (name) => storage.get(name) ?? null,
      setItem: (name, value) => storage.set(name, value),
      removeItem: (name) => storage.delete(name),
    },
  });
});

afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals(); });

it('allows another recovery after a successful load and the cooldown', async () => {
  route.error = new Error('Failed to fetch dynamically imported module');
  const firstFailure = await loadDashboard();
  void firstFailure();
  await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
  expect(storage.get(key)).toBe('1');

  route.error = null;
  const successfulLoad = await loadDashboard();
  expect((await successfulLoad()).default).toBeTypeOf('function');
  expect(storage.has(key)).toBe(false);
  storage.set('comvaga-preload-reload', String(Date.now() - 60_001));

  route.error = new Error('Failed to fetch dynamically imported module');
  const secondFailure = await loadDashboard();
  void secondFailure();
  await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(2));
});

it('keeps repeated failures from causing a reload loop', async () => {
  storage.set(key, '1');
  route.error = new Error('Failed to fetch dynamically imported module');
  const loader = await loadDashboard();
  await expect(loader()).rejects.toThrow(route.error);
  expect(reload).not.toHaveBeenCalled();
  expect(storage.get(key)).toBe('1');
});

it('preserves recovery markers for other routes', async () => {
  const otherKey = 'comvaga:lazy-route-reload:v1:/minha-area:ClientArea';
  storage.set(key, '1');
  storage.set(otherKey, '1');
  const loader = await loadDashboard();
  await loader();
  expect(storage.has(key)).toBe(false);
  expect(storage.get(otherKey)).toBe('1');
});

it('loads a valid route even when storage cleanup is denied', async () => {
  window.sessionStorage.removeItem = () => { throw new Error('Storage denied'); };
  const loader = await loadDashboard();
  expect((await loader()).default).toBeTypeOf('function');
  expect(reload).not.toHaveBeenCalled();
});

it('propagates errors unrelated to loading a route', async () => {
  route.error = new Error('Unexpected application error');
  const loader = await loadDashboard();
  await expect(loader()).rejects.toThrow(route.error);
  expect(reload).not.toHaveBeenCalled();
  expect(storage.size).toBe(0);
});

it('leaves a pending global recovery in charge instead of requesting another reload', async () => {
  vi.useFakeTimers();
  route.error = new Error('Failed to fetch dynamically imported module');
  const loader = await loadDashboard();
  const { requestPreloadReload } = await import('../../src/shared/lib/preloadRecovery');
  requestPreloadReload();
  const rejected = vi.fn();
  void loader().catch(rejected);
  await vi.advanceTimersByTimeAsync(100);
  expect(storage.has(key)).toBe(false);
  expect(reload).toHaveBeenCalledOnce();
  expect(rejected).not.toHaveBeenCalled();
});

it('does not recover a failed route after leaving its navigation context', async () => {
  route.error = new Error('Failed to fetch dynamically imported module');
  const loader = await loadDashboard();
  const loading = loader();
  window.location.pathname = '/minha-area';
  await expect(loading).rejects.toThrow(route.error);
  expect(reload).not.toHaveBeenCalled();
  expect(storage.size).toBe(0);
});
