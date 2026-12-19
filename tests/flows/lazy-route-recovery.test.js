import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const route = vi.hoisted(() => ({ error: null, missing: false }));
vi.mock('react', () => ({ lazy: (loader) => loader }));
vi.mock('../../src/pages/dashboard/Dashboard', () => ({
  get default() {
    if (route.error) throw route.error;
    return route.missing ? undefined : () => null;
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
  route.missing = false;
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

it('recovers a missing route export through its explicit code', async () => {
  route.missing = true;
  const loader = await loadDashboard();
  void loader();
  await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
  expect(storage.get(key)).toBe('1');
});

it('preserves the coded missing-export error when the cooldown blocks recovery', async () => {
  route.missing = true;
  storage.set('comvaga-preload-reload', String(Date.now()));
  const loader = await loadDashboard();
  await expect(loader()).rejects.toMatchObject({
    name: 'TypeError',
    code: 'LAZY_ROUTE_MISSING_EXPORT',
    message: 'Lazy route "Dashboard" did not return a default export.',
  });
  expect(reload).not.toHaveBeenCalled();
});

it('does not reload for a missing export after leaving that route', async () => {
  route.missing = true;
  const loader = await loadDashboard();
  const loading = loader();
  window.location.pathname = '/minha-area';
  await expect(loading).rejects.toHaveProperty('code', 'LAZY_ROUTE_MISSING_EXPORT');
  expect(reload).not.toHaveBeenCalled();
});

it.each([
  'Lazy route did not return a default export.',
  "Cannot read properties of undefined (reading 'default')",
])('does not use the unstructured phrase as a route reload trigger: %s', async (message) => {
  route.error = new TypeError(message);
  const loader = await loadDashboard();
  await expect(loader()).rejects.toBe(route.error);
  expect(reload).not.toHaveBeenCalled();
});
