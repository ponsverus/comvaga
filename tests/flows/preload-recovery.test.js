import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const reloadKey = 'comvaga-preload-reload';
let recovery;
let storage;
let reload;

beforeEach(async () => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-19T12:00:00Z'));
  storage = new Map();
  reload = vi.fn();
  const browserWindow = new EventTarget();
  Object.assign(browserWindow, {
    location: { pathname: '/a', search: '', reload },
    history: { state: { key: 'a' } },
    sessionStorage: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
    },
    performance: { getEntriesByType: () => [{ type: 'navigate' }] },
  });
  vi.stubGlobal('window', browserWindow);
  recovery = await import('../../src/shared/lib/preloadRecovery');
  await import('../../src/preloadErrorHandler');
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function preloadError() {
  const event = new Event('vite:preloadError', { cancelable: true });
  event.payload = new TypeError('Failed to fetch dynamically imported module');
  window.dispatchEvent(event);
  return event;
}

it('coordinates duplicate import errors into one reload and prevents Vite propagation', () => {
  expect(preloadError().defaultPrevented).toBe(true);
  expect(preloadError().defaultPrevented).toBe(true);
  expect(recovery.isPreloadReloadPending()).toBe(true);
  expect(reload).not.toHaveBeenCalled();
  vi.advanceTimersByTime(0);
  expect(reload).toHaveBeenCalledTimes(1);
  preloadError();
  vi.runAllTimers();
  expect(reload).toHaveBeenCalledTimes(1);
});

it('allows the PDF notice to render before the single scheduled reload', () => {
  recovery.requestPreloadReload({ kind: 'pdf' });
  expect(recovery.deferPreloadReload(1500)).toBe(true);
  vi.advanceTimersByTime(1000);
  expect(reload).not.toHaveBeenCalled();
  recovery.deferPreloadReload(1500);
  vi.advanceTimersByTime(500);
  expect(reload).toHaveBeenCalledTimes(1);
  recovery.deferPreloadReload(1500);
  vi.runAllTimers();
  expect(reload).toHaveBeenCalledTimes(1);
});

it('keeps the 60-second guard and propagates errors when reload is blocked', () => {
  storage.set(reloadKey, String(Date.now() - 10_000));
  expect(preloadError().defaultPrevented).toBe(false);
  expect(recovery.isPreloadReloadPending()).toBe(false);
  expect(recovery.deferPreloadReload(1500)).toBe(false);
  vi.runAllTimers();
  expect(reload).not.toHaveBeenCalled();
});

it('allows recovery after the cooldown expires', () => {
  storage.set(reloadKey, String(Date.now() - 60_000));
  expect(preloadError().defaultPrevented).toBe(true);
  vi.runAllTimers();
  expect(reload).toHaveBeenCalledOnce();
});

it.each(['navigate', 'reload'])('uses the navigation fallback when storage is unavailable after %s', (type) => {
  window.sessionStorage.getItem = () => { throw new Error('Storage unavailable'); };
  window.sessionStorage.setItem = () => { throw new Error('Storage unavailable'); };
  window.performance.getEntriesByType = () => [{ type }];
  expect(preloadError().defaultPrevented).toBe(type !== 'reload');
  vi.runAllTimers();
  expect(reload).toHaveBeenCalledTimes(type === 'reload' ? 0 : 1);
});

it('manual reload cancels a pending automatic attempt', () => {
  preloadError();
  recovery.deferPreloadReload(1500);
  recovery.reloadCurrentPage();
  vi.runAllTimers();
  expect(reload).toHaveBeenCalledOnce();
});

it('notifies only PDF consumers for PDF recovery and respects unsubscription', () => {
  const dismissed = vi.fn();
  const stop = recovery.subscribePreloadRecovery(dismissed);
  stop();
  const active = vi.fn(() => recovery.deferPreloadReload(1500));
  recovery.subscribePreloadRecovery(active);
  recovery.requestPreloadReload({ kind: 'pdf' });
  expect(dismissed).not.toHaveBeenCalled();
  expect(active).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(0);
  expect(reload).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1500);
  expect(reload).toHaveBeenCalledOnce();
});

it('recovers a route failure immediately without notifying a pending PDF consumer', async () => {
  const pdf = vi.fn(() => recovery.deferPreloadReload(2000));
  recovery.subscribePreloadRecovery(pdf);
  const pending = Promise.withResolvers();
  const loading = recovery.loadPreloadModule(() => pending.promise, { kind: 'route', isCurrent: () => true });
  const event = preloadError();
  expect(event.defaultPrevented).toBe(false);
  const rejection = expect(loading).rejects.toBe(event.payload);
  pending.reject(event.payload);
  await rejection;
  expect(pdf).not.toHaveBeenCalled();
  expect(recovery.deferPreloadReload(2000)).toBe(false);
  vi.runAllTimers();
  expect(reload).toHaveBeenCalledOnce();
});

it('associates a PDF import failure with the current PDF consumer and keeps its two-second notice', async () => {
  const pdf = vi.fn(() => recovery.deferPreloadReload(2000));
  recovery.subscribePreloadRecovery(pdf);
  const pending = Promise.withResolvers();
  const loading = recovery.loadPreloadModule(() => pending.promise, { kind: 'pdf' });
  const event = preloadError();
  const rejection = expect(loading).rejects.toBe(event.payload);
  pending.reject(event.payload);
  await rejection;
  expect(pdf).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(1999);
  expect(reload).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(reload).toHaveBeenCalledOnce();
});

it.each([false, true])('discards a delayed B failure after moving to C or a new B entry (return=%s)', async (returnToB) => {
  window.location.pathname = '/b';
  window.history.state.key = 'b-first';
  const isCurrent = recovery.capturePreloadContext();
  const pending = Promise.withResolvers();
  const loading = recovery.loadPreloadModule(() => pending.promise, { kind: 'route', isCurrent });
  window.location.pathname = '/c';
  window.history.state.key = 'c';
  if (returnToB) {
    window.location.pathname = '/b';
    window.history.state.key = 'b-second';
  }
  const event = preloadError();
  const rejection = expect(loading).rejects.toBe(event.payload);
  pending.reject(event.payload);
  await rejection;
  vi.runAllTimers();
  expect(isCurrent()).toBe(false);
  expect(reload).not.toHaveBeenCalled();
  expect(storage.size).toBe(0);
});

it('does not recover a PDF import that has no current consumer', async () => {
  const pdf = vi.fn();
  const isCurrent = recovery.capturePreloadContext();
  recovery.subscribePreloadRecovery(pdf, { kind: 'pdf', isCurrent });
  const pending = Promise.withResolvers();
  const loading = recovery.loadPreloadModule(() => pending.promise, { kind: 'pdf' });
  window.location.pathname = '/other';
  const event = preloadError();
  const rejection = expect(loading).rejects.toBe(event.payload);
  pending.reject(event.payload);
  await rejection;
  vi.runAllTimers();
  expect(pdf).not.toHaveBeenCalled();
  expect(reload).not.toHaveBeenCalled();
});

it('gives a current route priority over an already delayed PDF recovery without a second reload', () => {
  const pdf = vi.fn(() => recovery.deferPreloadReload(2000));
  recovery.subscribePreloadRecovery(pdf);
  recovery.requestPreloadReload({ kind: 'pdf' });
  vi.advanceTimersByTime(500);
  recovery.requestPreloadReload({ kind: 'route' });
  expect(recovery.deferPreloadReload(2000)).toBe(false);
  vi.runAllTimers();
  expect(pdf).toHaveBeenCalledOnce();
  expect(reload).toHaveBeenCalledOnce();
});

it('keeps fallback recovery for an unclaimed event while another managed load is pending', async () => {
  const pdf = vi.fn();
  recovery.subscribePreloadRecovery(pdf);
  const pending = Promise.withResolvers();
  const loading = recovery.loadPreloadModule(() => pending.promise, { kind: 'pdf' });
  preloadError();
  pending.resolve({ default: true });
  await loading;
  vi.runAllTimers();
  expect(pdf).not.toHaveBeenCalled();
  expect(reload).toHaveBeenCalledOnce();
});

it('preserves the cooldown for an owned route error', async () => {
  storage.set(reloadKey, String(Date.now() - 1000));
  const pending = Promise.withResolvers();
  const loading = recovery.loadPreloadModule(() => pending.promise, { kind: 'route', isCurrent: () => true });
  const event = preloadError();
  const rejection = expect(loading).rejects.toBe(event.payload);
  pending.reject(event.payload);
  await rejection;
  vi.runAllTimers();
  expect(reload).not.toHaveBeenCalled();
});

it('notifies only the new PDF consumer when a shared import finishes after navigation', async () => {
  const oldPdf = vi.fn();
  recovery.subscribePreloadRecovery(oldPdf, { kind: 'pdf', isCurrent: recovery.capturePreloadContext() });
  const pending = Promise.withResolvers();
  const loading = recovery.loadPreloadModule(() => pending.promise, { kind: 'pdf' });
  window.location.pathname = '/client';
  window.history.state.key = 'client';
  const currentPdf = vi.fn(() => recovery.deferPreloadReload(2000));
  recovery.subscribePreloadRecovery(currentPdf, { kind: 'pdf', isCurrent: recovery.capturePreloadContext() });
  const event = preloadError();
  const rejection = expect(loading).rejects.toBe(event.payload);
  pending.reject(event.payload);
  await rejection;
  expect(oldPdf).not.toHaveBeenCalled();
  expect(currentPdf).toHaveBeenCalledOnce();
  vi.runAllTimers();
  expect(reload).toHaveBeenCalledOnce();
});

it('recognizes the explicit missing-export code without depending on message wording', () => {
  const error = Object.assign(new TypeError('An unrelated diagnostic message'), { code: 'LAZY_ROUTE_MISSING_EXPORT' });
  expect(recovery.isRecoverableLazyLoadError(error)).toBe(true);
});

it.each([
  'Failed to fetch dynamically imported module',
  'Importing a module script failed',
  'Error loading dynamically imported module',
  'Loading chunk 7 failed',
  'ChunkLoadError',
])('preserves the specific loading fallback: %s', (message) => {
  expect(recovery.isRecoverableLazyLoadError(new Error(message))).toBe(true);
});

it.each([
  'Lazy route did not return a default export.',
  "Cannot read properties of undefined (reading 'default')",
])('propagates an unstructured broad error without requesting reload: %s', async (message) => {
  const error = new TypeError(message);
  expect(recovery.isRecoverableLazyLoadError(error)).toBe(false);
  await expect(recovery.loadPreloadModule(() => Promise.reject(error), { kind: 'route', isCurrent: () => true })).rejects.toBe(error);
  vi.runAllTimers();
  expect(reload).not.toHaveBeenCalled();
});

it('still honors a Vite loading event even when its payload has the removed phrase', async () => {
  const pending = Promise.withResolvers();
  const loading = recovery.loadPreloadModule(() => pending.promise, { kind: 'route', isCurrent: () => true });
  const error = new TypeError("Cannot read properties of undefined (reading 'default')");
  const event = new Event('vite:preloadError', { cancelable: true });
  event.payload = error;
  window.dispatchEvent(event);
  const rejection = expect(loading).rejects.toBe(error);
  pending.reject(error);
  await rejection;
  vi.runAllTimers();
  expect(reload).toHaveBeenCalledOnce();
});
