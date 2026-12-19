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
    location: { reload },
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
  preloadError();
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

it('notifies a preparing consumer before navigating and respects unsubscription', () => {
  const dismissed = vi.fn();
  const stop = recovery.subscribePreloadRecovery(dismissed);
  stop();
  const active = vi.fn(() => recovery.deferPreloadReload(1500));
  recovery.subscribePreloadRecovery(active);
  preloadError();
  expect(dismissed).not.toHaveBeenCalled();
  expect(active).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(0);
  expect(reload).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1500);
  expect(reload).toHaveBeenCalledOnce();
});
